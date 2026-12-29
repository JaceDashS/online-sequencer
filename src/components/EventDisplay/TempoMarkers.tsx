/**
 * 룰러의 템포 변화 표시. 어레인지 룰러에서는 더하고, 고치고, 옮기고, 지웁니다.
 */
import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { TempoEvent } from '../../types/project';
import { formatBpm, tempoEventAt } from '../../domain/timing/tempoMap';
import { addTempoChange, editBpm, moveTempoChange, removeTempoChanges } from '../../store/actions/userEdits';
import { getProject } from '../../store/projectState';
import { getPpqn, getTimeSignature } from '../../utils/midiTickUtils';
import { getPlaybackTime } from '../../utils/playbackTimeStore';
import { isModalOpen, ownsKeyboard } from '../../utils/keyboardScope';
import { showWarning } from '../../utils/toastStore';
import { createArrangementGrid, type ArrangementGrid } from './arrangementGrid';
import {
  nextFreeTempoTick, snapTempoTick, tempoPosition, tempoStepTicks, type TempoMarkerGroup,
} from './tempoMarkerLayout';
import { TempoEditor, TempoMenu, type TempoMenuItem } from './TempoPopup';
import { releaseTimelinePointer } from './timelineFollow';
import styles from './TempoMarkers.module.css';

/** 합친 표시의 목록에 한 번에 보이는 항목 수 */
const LIST_LIMIT = 200;
/** 이만큼 움직여야 끌기입니다. */
const DRAG_THRESHOLD_PX = 3;

interface Props {
  groups: TempoMarkerGroup[];
  tempoMap: TempoEvent[];
  grid: ArrangementGrid;
  pixelsPerSecond: number;
  startTime: number;
  quantize: boolean;
  readOnly: boolean;
  /** 눈금이 그려지는 요소. 좌표의 기준이며 여기의 context menu를 받습니다. */
  ruler: React.RefObject<HTMLDivElement | null>;
  /** 그리는 범위(px) */
  from: number;
  to: number;
}

type Overlay =
  | { type: 'menu'; x: number; y: number; items: TempoMenuItem[]; tick: number }
  | { type: 'editor'; x: number; y: number; tick: number };

interface Drag { tick: number; startX: number; to: number | null; x: number }

const bpmOf = (event: TempoEvent) => formatBpm(60_000_000 / event.mpqn);

/** 화면 밖의 위치는 공용 스크롤바를 움직여 보여 줍니다. */
function reveal(x: number): void {
  const scrollbar = document.getElementById('timeline-scrollbar');
  if (!scrollbar) return;
  if (x < scrollbar.scrollLeft || x > scrollbar.scrollLeft + scrollbar.clientWidth - 40) {
    scrollbar.scrollLeft = Math.max(0, x - scrollbar.clientWidth / 2);
  }
}

/** 화면 밖의 표시가 초점을 받으면 브라우저가 감춰진 영역을 옆으로 밀므로 되돌립니다. 가로 이동은 타임라인 스크롤바가 맡습니다. */
function resetSideScroll(element: HTMLElement): void {
  for (let parent = element.parentElement; parent; parent = parent.parentElement) {
    if (parent.scrollLeft !== 0 && getComputedStyle(parent).overflowX === 'hidden') parent.scrollLeft = 0;
  }
}

export function TempoMarkers({
  groups, tempoMap, grid, pixelsPerSecond, startTime, quantize, readOnly, ruler, from, to,
}: Props) {
  const [overlay, setOverlay] = useState<Overlay | null>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  /** 다시 그린 뒤 초점을 줄 템포 변화. 표시가 그려질 때까지 남겨 둡니다. */
  const focusTick = useRef<number | null>(null);

  const xOf = useCallback((tick: number) => (grid.tickTime(tick) - startTime) * pixelsPerSecond,
    [grid, pixelsPerSecond, startTime]);

  useLayoutEffect(() => {
    const tick = focusTick.current;
    if (tick === null) return;
    const group = groups.find(item => item.events.some(event => event.tick === tick));
    if (!group) return;
    reveal(group.x);
    const element = ruler.current?.querySelector<HTMLElement>(`[data-tempo-tick="${group.events[0].tick}"]`);
    if (!element) return;
    element.focus({ preventScroll: true });
    focusTick.current = null;
  });

  const close = useCallback((restoreFocus: boolean) => {
    setOverlay(current => {
      if (restoreFocus && current) focusTick.current = current.tick;
      return null;
    });
  }, []);

  const openEditor = (tick: number, x?: number, y?: number) => {
    const rect = ruler.current?.getBoundingClientRect();
    if (!rect) return;
    reveal(xOf(tick));
    setOverlay({ type: 'editor', tick, x: x ?? rect.left + xOf(tick), y: y ?? rect.bottom + 2 });
  };

  const add = (tick: number, x?: number, y?: number) => {
    if (tick > 0 && addTempoChange(tick)) openEditor(tick, x, y);
  };

  const remove = (ticks: number[]) => {
    // 지운 자리의 이웃에 초점을 남겨 키보드로 이어서 쓸 수 있게 합니다.
    const next = tempoMap.find(event => event.tick > ticks[ticks.length - 1])
      ?? tempoMap.filter(event => event.tick > 0 && event.tick < ticks[0]).at(-1);
    removeTempoChanges(ticks);
    setOverlay(null);
    focusTick.current = next?.tick ?? null;
  };

  const menuFor = (group: TempoMarkerGroup, x: number, y: number): Overlay => {
    const [first] = group.events;
    const items: TempoMenuItem[] = group.events.length === 1 ? [
      { label: 'Edit tempo', run: () => openEditor(first.tick, x, y) },
      { label: 'Remove tempo change', run: () => remove([first.tick]) },
    ] : [
      { label: `Remove ${group.events.length} tempo changes`, run: () => remove(group.events.map(event => event.tick)) },
      ...group.events.slice(0, LIST_LIMIT).map(event => ({
        label: `${tempoPosition(grid, event.tick)}: ${bpmOf(event)} BPM`,
        run: () => openEditor(event.tick, x, y),
      })),
      ...(group.events.length > LIST_LIMIT
        ? [{ label: `${group.events.length - LIST_LIMIT} more, zoom in to reach them`, disabled: true, run: () => {} }] : []),
    ];
    return { type: 'menu', x, y, items, tick: first.tick };
  };

  const activate = (group: TempoMarkerGroup, element: Element) => {
    const rect = element.getBoundingClientRect();
    if (group.events.length === 1) openEditor(group.events[0].tick, rect.left, rect.bottom + 2);
    else setOverlay(menuFor(group, rect.left, rect.bottom + 2));
  };

  // 룰러의 context menu와 T 키는 눈금 전체에 걸치므로 여기서 듣습니다.
  const latest = useRef({ groups, menuFor, add, quantize, grid, pixelsPerSecond, startTime, tempoMap });
  useLayoutEffect(() => {
    latest.current = { groups, menuFor, add, quantize, grid, pixelsPerSecond, startTime, tempoMap };
  });
  useEffect(() => {
    const element = ruler.current;
    if (!element || readOnly) return;
    const contextMenu = (event: MouseEvent) => {
      event.preventDefault();
      const { groups, menuFor, add, quantize, grid, pixelsPerSecond, startTime, tempoMap } = latest.current;
      const marker = (event.target as Element).closest<HTMLElement>('[data-tempo-tick]');
      const group = marker && groups.find(item => item.events[0].tick === Number(marker.dataset.tempoTick));
      if (group) {
        setOverlay(menuFor(group, event.clientX, event.clientY));
        return;
      }
      const seconds = startTime + (event.clientX - element.getBoundingClientRect().left) / pixelsPerSecond;
      const tick = snapTempoTick(grid, seconds, pixelsPerSecond, quantize);
      const taken = !!tempoEventAt(tempoMap, tick);
      setOverlay({
        type: 'menu', x: event.clientX, y: event.clientY, tick,
        items: [{
          label: taken && tick > 0 ? 'Edit tempo change here' : 'Add tempo change here',
          disabled: tick <= 0,
          run: () => { setOverlay(null); add(tick, event.clientX, event.clientY); },
        }],
      });
    };
    element.addEventListener('contextmenu', contextMenu);
    return () => element.removeEventListener('contextmenu', contextMenu);
  }, [ruler, readOnly]);

  useEffect(() => {
    if (readOnly) return;
    const addAtPlayhead = (event: KeyboardEvent) => {
      if ((event.key !== 't' && event.key !== 'T') || event.ctrlKey || event.metaKey || event.altKey || event.repeat) return;
      const target = event.target;
      if (!(target instanceof HTMLElement) || ownsKeyboard(target) || isModalOpen()) return;
      const textInput = target instanceof HTMLInputElement && target.type !== 'range';
      if (textInput || target.tagName === 'TEXTAREA' || target.isContentEditable) return;
      event.preventDefault();
      const { add, quantize, grid, pixelsPerSecond } = latest.current;
      const tick = snapTempoTick(grid, getPlaybackTime(), pixelsPerSecond, quantize);
      if (tick > 0) add(tick);
      else showWarning('The song start already has a tempo. Move the playhead to add a change.');
    };
    window.addEventListener('keydown', addAtPlayhead);
    return () => window.removeEventListener('keydown', addAtPlayhead);
  }, [readOnly]);

  const dragging = drag !== null;
  const dragTick = drag?.tick;
  useEffect(() => {
    if (dragTick === undefined || !ruler.current) return;
    const project = getProject();
    // 끄는 항목을 뺀 템포로 위치를 읽어야 놓은 자리에 표시가 남습니다.
    const without = createArrangementGrid(tempoMap.filter(event => event.tick !== dragTick),
      getTimeSignature(project), getPpqn(project));
    let current: Drag | null = null;
    const move = (event: MouseEvent) => {
      setDrag(previous => {
        if (!previous) return previous;
        if (previous.to === null && Math.abs(event.clientX - previous.startX) <= DRAG_THRESHOLD_PX) {
          return current = previous;
        }
        const pointer = event.clientX - ruler.current!.getBoundingClientRect().left;
        const seconds = startTime + pointer / pixelsPerSecond;
        const snapped = snapTempoTick(without, seconds, pixelsPerSecond, quantize);
        const tick = snapped > 0 ? snapped : Math.round(tempoStepTicks(without, 0, pixelsPerSecond, quantize));
        return current = { ...previous, to: tick, x: (without.tickTime(tick) - startTime) * pixelsPerSecond };
      });
    };
    const cancel = () => {
      releaseTimelinePointer();
      setDrag(null);
    };
    const drop = () => {
      setDrag(null);
      if (current?.to == null || current.to === current.tick) return;
      moveTempoChange(current.tick, current.to);
      focusTick.current = current.to;
    };
    const key = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      cancel();
    };
    document.addEventListener('mousemove', move);
    document.addEventListener('mouseup', drop);
    window.addEventListener('blur', cancel);
    window.addEventListener('keydown', key, true);
    return () => {
      document.removeEventListener('mousemove', move);
      document.removeEventListener('mouseup', drop);
      window.removeEventListener('blur', cancel);
      window.removeEventListener('keydown', key, true);
    };
  }, [dragTick, ruler, tempoMap, startTime, pixelsPerSecond, quantize]);

  const keyDown = (group: TempoMarkerGroup) => (event: React.KeyboardEvent<HTMLElement>) => {
    const [first] = group.events;
    const single = group.events.length === 1;
    const horizontal = event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : 0;
    if (!horizontal && !['Enter', 'F2', 'Delete', 'Backspace'].includes(event.key)) return;
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    // 전역 단축키(합치기, 선택 삭제)까지 가지 않게 합니다.
    event.preventDefault();
    event.stopPropagation();
    if (event.key === 'Enter' || event.key === 'F2' || (!single && !horizontal)) {
      activate(group, event.currentTarget);
    } else if (horizontal) {
      if (!single) return;
      const step = tempoStepTicks(grid, first.tick, pixelsPerSecond, quantize);
      const next = nextFreeTempoTick(tempoMap, first.tick, step, horizontal);
      if (next === null) return;
      moveTempoChange(first.tick, next);
      focusTick.current = next;
    } else {
      remove([first.tick]);
    }
  };

  return (
    <>
      {groups.map(group => {
        const [first] = group.events;
        const moving = dragging && drag.to !== null && group.events.length === 1 && drag.tick === first.tick;
        const x = moving ? drag.x : group.x;
        if (!moving && (x + group.width < from || x > to)) return null;
        const label = moving ? bpmOf(first) : group.label;
        const description = group.events.length === 1
          ? `Tempo change to ${bpmOf(first)} BPM at ${tempoPosition(grid, first.tick)}`
          : `${group.events.length} tempo changes from ${tempoPosition(grid, first.tick)}`;
        const style = { left: `${x}px`, width: `${group.width}px` };
        if (readOnly) {
          return (
            <span key={first.tick} className={`${styles.marker} ${styles.readOnly}`} style={style}
              data-tempo-tick={first.tick} data-tempo-count={group.events.length} role="img" aria-label={description}>
              {label}
            </span>
          );
        }
        return (
          <button
            key={first.tick} type="button" className={`${styles.marker} ${moving ? styles.moving : ''}`} style={style}
            data-tempo-tick={first.tick} data-tempo-count={group.events.length}
            aria-label={description} title={description}
            onMouseDown={(event) => {
              // Ctrl과 Alt의 범위 조작은 룰러의 것입니다.
              if (event.ctrlKey || event.metaKey || event.altKey) return;
              event.preventDefault();
              event.stopPropagation();
              event.currentTarget.focus({ preventScroll: true });
              if (event.button === 0 && group.events.length === 1) {
                setDrag({ tick: first.tick, startX: event.clientX, to: null, x: group.x });
              }
            }}
            onDoubleClick={(event) => {
              event.stopPropagation();
              activate(group, event.currentTarget);
            }}
            onKeyDown={keyDown(group)}
            // Tab으로 화면 밖의 표시에 가면 공용 스크롤바를 따라 옮깁니다.
            onFocus={event => {
              resetSideScroll(event.currentTarget);
              reveal(group.x);
            }}
          >
            {label}
          </button>
        );
      })}
      {overlay?.type === 'menu' && !readOnly && (
        <TempoMenu x={overlay.x} y={overlay.y} items={overlay.items} onClose={close} />
      )}
      {overlay?.type === 'editor' && !readOnly && tempoEventAt(tempoMap, overlay.tick) && (
        <TempoEditor
          key={overlay.tick} x={overlay.x} y={overlay.y}
          bpm={60_000_000 / tempoEventAt(tempoMap, overlay.tick)!.mpqn}
          onCommit={bpm => editBpm(bpm, overlay.tick)}
          onRemove={overlay.tick > 0 ? () => remove([overlay.tick]) : undefined}
          onClose={close}
        />
      )}
    </>
  );
}

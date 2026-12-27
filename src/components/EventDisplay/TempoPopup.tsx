import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { OWN_KEYBOARD_ATTRIBUTE } from '../../utils/keyboardScope';
import { formatBpm, MAX_BPM, MIN_BPM, parseBpm } from '../../domain/timing/tempoMap';
import styles from './TempoMarkers.module.css';

export interface TempoMenuItem { label: string; disabled?: boolean; run(): void }

/** 화면 좌표에 띄우고, 바깥을 누르거나 창 크기가 바뀌면 닫습니다. */
function Popup({ x, y, role, label, onClose, children }: {
  x: number; y: number; role: 'menu' | 'dialog'; label: string;
  onClose(restoreFocus: boolean): void; children: React.ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState({ left: x, top: y });
  useLayoutEffect(() => {
    const { width, height } = ref.current!.getBoundingClientRect();
    setPosition({
      left: Math.max(4, Math.min(x, window.innerWidth - width - 4)),
      top: Math.max(4, Math.min(y, window.innerHeight - height - 4)),
    });
  }, [x, y]);
  useEffect(() => {
    const outside = (event: PointerEvent) => {
      if (!ref.current?.contains(event.target as Node)) onClose(false);
    };
    const resize = () => onClose(false);
    window.addEventListener('pointerdown', outside, true);
    window.addEventListener('resize', resize);
    return () => {
      window.removeEventListener('pointerdown', outside, true);
      window.removeEventListener('resize', resize);
    };
  }, [onClose]);
  return createPortal(
    <div
      ref={ref} role={role} aria-label={label} className={styles.popup} style={position}
      {...{ [OWN_KEYBOARD_ATTRIBUTE]: true }}
      // 포털의 이벤트도 React 트리를 따라 룰러로 올라가므로 여기서 멈춥니다.
      onMouseDown={event => event.stopPropagation()}
      onDoubleClick={event => event.stopPropagation()}
      onContextMenu={event => { event.preventDefault(); event.stopPropagation(); }}
      onKeyDown={event => {
        if (event.key === 'Escape') {
          event.preventDefault();
          onClose(true);
        }
        event.stopPropagation();
      }}
    >
      {children}
    </div>,
    document.body,
  );
}

export function TempoMenu({ x, y, items, onClose }: {
  x: number; y: number; items: TempoMenuItem[]; onClose(restoreFocus: boolean): void;
}) {
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => list.current?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus({ preventScroll: true }), []);
  const step = (event: React.KeyboardEvent) => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    event.preventDefault();
    const buttons = Array.from(list.current!.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'));
    const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
    buttons[(at + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length]?.focus();
  };
  return (
    <Popup x={x} y={y} role="menu" label="Tempo" onClose={onClose}>
      <div ref={list} className={styles.menu} onKeyDown={step}>
        {items.map(item => (
          <button key={item.label} type="button" role="menuitem" className={styles.menuItem}
            disabled={item.disabled} onClick={item.run}>
            {item.label}
          </button>
        ))}
      </div>
    </Popup>
  );
}

/** BPM 입력란. Enter나 바깥 누르기로 확정하고 Escape로 버립니다. */
export function TempoEditor({ x, y, bpm, onCommit, onRemove, onClose }: {
  x: number; y: number; bpm: number;
  onCommit(bpm: number): void; onRemove?(): void; onClose(restoreFocus: boolean): void;
}) {
  const [initial] = useState(() => formatBpm(bpm));
  const [text, setText] = useState(initial);
  const input = useRef<HTMLInputElement>(null);
  const done = useRef(false);
  const state = useRef({ text, onCommit });
  useLayoutEffect(() => { state.current = { text, onCommit }; });
  useEffect(() => {
    input.current?.focus({ preventScroll: true });
    input.current?.select();
  }, []);
  // 고치지 않았으면 가져온 소수 템포나 그 사이의 원격 변경을 덮어쓰지 않습니다.
  const finish = React.useCallback((commit: boolean, restoreFocus: boolean) => {
    if (done.current) return;
    done.current = true;
    const next = parseBpm(state.current.text);
    if (commit && state.current.text !== initial && next !== null) state.current.onCommit(next);
    onClose(restoreFocus);
  }, [initial, onClose]);
  const dismiss = React.useCallback((restoreFocus: boolean) => finish(!restoreFocus, restoreFocus), [finish]);
  return (
    <Popup x={x} y={y} role="dialog" label="Edit tempo" onClose={dismiss}>
      <div className={styles.editor}>
        <label>
          BPM
          <input
            ref={input} className={styles.input} type="text" inputMode="decimal" value={text}
            title={`${MIN_BPM} to ${MAX_BPM}`}
            onChange={event => setText(event.target.value.replace(/[^0-9.,]/g, ''))}
            onKeyDown={event => { if (event.key === 'Enter') finish(true, true); }}
          />
        </label>
        {onRemove && (
          <button type="button" className={styles.menuItem} onClick={() => { done.current = true; onRemove(); }}>
            Remove
          </button>
        )}
      </div>
    </Popup>
  );
}

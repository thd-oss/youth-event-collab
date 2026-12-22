import React, { useRef } from 'react';
import { Calculator, Layers } from 'lucide-react';

export type AppWorkspaceMode = 'collab' | 'finance';

export interface AppModeSwitchProps {
  mode: AppWorkspaceMode;
  onChange: (mode: AppWorkspaceMode) => void;
}

const MODE_OPTIONS: ReadonlyArray<{
  id: AppWorkspaceMode;
  compactLabel: string;
  fullLabel: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'collab', compactLabel: '협업', fullLabel: '행사 협업', icon: Layers },
  { id: 'finance', compactLabel: '회계', fullLabel: '회계·결산', icon: Calculator },
];

export const AppModeSwitch: React.FC<AppModeSwitchProps> = ({
  mode,
  onChange,
}) => {
  const tabRefs = useRef<Record<AppWorkspaceMode, HTMLButtonElement | null>>({
    collab: null,
    finance: null,
  });

  const handleKeyDown = (
    event: React.KeyboardEvent<HTMLButtonElement>,
    currentIndex: number
  ) => {
    let nextIndex: number | null = null;
    if (event.key === 'ArrowRight') {
      nextIndex = (currentIndex + 1) % MODE_OPTIONS.length;
    } else if (event.key === 'ArrowLeft') {
      nextIndex = (currentIndex - 1 + MODE_OPTIONS.length) % MODE_OPTIONS.length;
    } else if (event.key === 'Home') {
      nextIndex = 0;
    } else if (event.key === 'End') {
      nextIndex = MODE_OPTIONS.length - 1;
    }
    if (nextIndex === null) return;
    event.preventDefault();
    const targetMode = MODE_OPTIONS[nextIndex].id;
    onChange(targetMode);
    tabRefs.current[targetMode]?.focus();
  };

  return (
    <div
      role="tablist"
      aria-label="앱 모드 전환"
      className="relative inline-grid shrink-0 grid-cols-2 items-center rounded-full bg-surface-recessed p-0.5"
    >
      <span
        aria-hidden="true"
        className={`pointer-events-none absolute inset-y-0.5 left-0.5 w-[calc(50%-2px)] rounded-full bg-white shadow-xs transition-transform duration-200 ease-out ${
          mode === 'finance' ? 'translate-x-full' : 'translate-x-0'
        }`}
      />
      {MODE_OPTIONS.map((option, index) => {
        const Icon = option.icon;
        const selected = mode === option.id;
        const activeTextClass =
          option.id === 'finance' ? 'text-brand-primary' : 'text-ink-primary';
        const iconAccentClass =
          selected && option.id === 'collab' ? 'text-brand-primary' : '';

        return (
          <button
            key={option.id}
            ref={(el) => {
              tabRefs.current[option.id] = el;
            }}
            type="button"
            role="tab"
            aria-selected={selected}
            tabIndex={selected ? 0 : -1}
            onClick={() => onChange(option.id)}
            onKeyDown={(e) => handleKeyDown(e, index)}
            className={`relative z-10 inline-flex items-center justify-center gap-t1 whitespace-nowrap rounded-full px-2.5 py-1 text-[11.5px] font-bold leading-none transition-colors duration-200 sm:gap-t1 sm:px-3 sm:py-1.5 sm:text-[12.5px] ${
              selected
                ? activeTextClass
                : 'text-ink-muted hover:text-ink-primary'
            }`}
          >
            <Icon
              className={`hidden h-3.5 w-3.5 shrink-0 min-[380px]:block ${iconAccentClass}`}
            />
            <span className="sm:hidden">{option.compactLabel}</span>
            <span className="hidden sm:inline">{option.fullLabel}</span>
          </button>
        );
      })}
    </div>
  );
};

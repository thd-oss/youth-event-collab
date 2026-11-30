import React, { useRef } from 'react';
import { Calculator, Layers } from 'lucide-react';

export type AppWorkspaceMode = 'collab' | 'finance';

export interface AppModeSwitchBarProps {
  mode: AppWorkspaceMode;
  onChange: (mode: AppWorkspaceMode) => void;
  memberName: string;
  roleLabel?: string;
}

const MODE_OPTIONS: ReadonlyArray<{
  id: AppWorkspaceMode;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'collab', label: '행사 협업', icon: Layers },
  { id: 'finance', label: '회계·결산', icon: Calculator },
];

export const AppModeSwitchBar: React.FC<AppModeSwitchBarProps> = ({
  mode,
  onChange,
  memberName,
  roleLabel,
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
    <div className="no-print sticky top-0 z-40 border-b border-[#E5E8EB] bg-[#FAFBFD]/95 backdrop-blur-md safe-area-top">
      <div className="mx-auto flex h-[var(--mode-bar-h)] max-w-7xl items-center justify-between gap-2 px-4 md:px-5 lg:px-6">
        <div
          role="tablist"
          aria-label="앱 모드 전환"
          className="relative inline-grid shrink-0 grid-cols-2 items-center rounded-full bg-[#E8ECF1] p-0.5"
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
              option.id === 'finance'
                ? 'font-bold text-[#1B64DA]'
                : 'font-bold text-[#191F28]';
            const iconAccentClass =
              selected && option.id === 'collab' ? 'text-[#3182F6]' : '';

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
                className={`relative z-10 inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-1 text-[12px] leading-none transition-colors duration-200 sm:px-3 ${
                  selected
                    ? activeTextClass
                    : 'font-semibold text-[#6B7684] hover:text-[#191F28]'
                }`}
              >
                <Icon className={`h-3.5 w-3.5 shrink-0 ${iconAccentClass}`} />
                <span>{option.label}</span>
              </button>
            );
          })}
        </div>

        <div className="hidden min-w-0 items-center gap-1.5 text-[11.5px] font-semibold text-[#6B7684] sm:flex">
          <span className="shrink-0 whitespace-nowrap font-bold text-[#191F28]">
            {memberName}
          </span>
          {roleLabel && (
            <>
              <span aria-hidden="true" className="shrink-0 text-[#D1D6DB]">
                ·
              </span>
              <span className="min-w-0 truncate">{roleLabel}</span>
            </>
          )}
        </div>
      </div>
    </div>
  );
};

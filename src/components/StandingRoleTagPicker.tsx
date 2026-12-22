import React from 'react';
import { Check } from 'lucide-react';
import { COLOR_PALETTE, StandingRoleDef } from '../types/domain';

export interface StandingRoleTagPickerProps {
  standingRoles: StandingRoleDef[];
  selectedRoleIds: string[];
  onChange: (nextRoleIds: string[]) => void;
  disabled?: boolean;
  compact?: boolean;
  emptyLabel?: string;
  ariaLabel?: string;
  isRoleDeselectBlocked?: (role: StandingRoleDef) => boolean;
  onBlockedDeselect?: (role: StandingRoleDef) => void;
}

export const StandingRoleTagPicker: React.FC<StandingRoleTagPickerProps> = ({
  standingRoles,
  selectedRoleIds,
  onChange,
  disabled = false,
  compact = false,
  emptyLabel = '일반 리더',
  ariaLabel = '직책 태그 선택',
  isRoleDeselectBlocked,
  onBlockedDeselect,
}) => {
  const selectedSet = new Set(selectedRoleIds);
  const isEmptySelected = selectedRoleIds.length === 0;
  const chipSizeClass = compact
    ? 'px-2 py-1 text-[11.5px] leading-4'
    : 'px-2.5 py-1.5 text-[12px] leading-4';

  const handleSelectEmpty = () => {
    if (disabled || isEmptySelected) return;
    if (isRoleDeselectBlocked) {
      const blockedRole = standingRoles.find(
        (role) => selectedSet.has(role.id) && isRoleDeselectBlocked(role)
      );
      if (blockedRole) {
        onBlockedDeselect?.(blockedRole);
        return;
      }
    }
    onChange([]);
  };

  const handleToggleRole = (role: StandingRoleDef) => {
    if (disabled) return;
    const isSelected = selectedSet.has(role.id);
    if (isSelected) {
      if (isRoleDeselectBlocked?.(role)) {
        onBlockedDeselect?.(role);
        return;
      }
      onChange(selectedRoleIds.filter((id) => id !== role.id));
      return;
    }
    const nextIds = standingRoles
      .map((r) => r.id)
      .filter((id) => id === role.id || selectedSet.has(id));
    onChange(nextIds);
  };

  return (
    <div
      role="group"
      aria-label={ariaLabel}
      className="flex flex-wrap items-center gap-t2"
    >
      <button
        type="button"
        disabled={disabled}
        aria-pressed={isEmptySelected}
        onClick={handleSelectEmpty}
        className={`inline-flex shrink-0 items-center gap-t1 whitespace-nowrap rounded-lg border font-semibold transition disabled:cursor-not-allowed disabled:opacity-50 ${chipSizeClass} ${
          isEmptySelected
            ? 'border-ink-primary bg-ink-primary text-white'
            : 'border-transparent bg-surface-canvas text-ink-muted hover:bg-line hover:text-ink-secondary'
        }`}
      >
        {isEmptySelected && <Check className="h-3 w-3 shrink-0" />}
        <span>{emptyLabel}</span>
      </button>

      {standingRoles.map((role) => {
        const selected = selectedSet.has(role.id);
        const palette = COLOR_PALETTE[role.colorToken] || COLOR_PALETTE.slate;
        return (
          <button
            key={role.id}
            type="button"
            disabled={disabled}
            aria-pressed={selected}
            onClick={() => handleToggleRole(role)}
            className={`inline-flex shrink-0 items-center gap-t1 whitespace-nowrap rounded-lg border font-semibold transition disabled:cursor-not-allowed disabled:opacity-50 ${chipSizeClass} ${
              selected
                ? ''
                : 'border-transparent bg-surface-canvas text-ink-secondary hover:bg-line hover:text-ink-primary'
            }`}
            style={
              selected
                ? {
                    backgroundColor: palette.softBg,
                    borderColor: palette.border,
                    color: palette.text,
                  }
                : undefined
            }
          >
            {selected ? (
              <Check className="h-3 w-3 shrink-0" />
            ) : (
              <span
                aria-hidden="true"
                className="h-1.5 w-1.5 shrink-0 rounded-full"
                style={{ backgroundColor: palette.dot }}
              />
            )}
            <span>{role.name}</span>
          </button>
        );
      })}
    </div>
  );
};

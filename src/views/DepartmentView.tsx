import React from 'react';
import { CalendarCheck2, Network, Wallet } from 'lucide-react';
import {
  AppSnapshot,
  DepartmentSubTab,
  FiscalTerm,
  Member,
  MinistryBudgetPolicy,
  RotationSchedule,
  RotationSlot,
} from '../types/domain';
import {
  canEditMonthlyMeetings,
  getMemberEffectiveCapabilities,
} from '../utils/permissions';
import { OrgChartPanel, OrgChartSaveBundle } from '../components/OrgChartPanel';
import { RotationSchedulePanel } from '../components/RotationSchedulePanel';
import { MinistryBudgetStatusPanel } from '../components/MinistryBudgetStatusPanel';
import { PageHeaderChrome, ResponsiveTabStrip } from '../components/UiPrimitives';

interface DepartmentViewProps {
  snapshot: AppSnapshot;
  activeTerm: FiscalTerm;
  currentMember: Member;
  subTab: DepartmentSubTab;
  onChangeSubTab: (tab: DepartmentSubTab) => void;
  onUpdateSnapshot: (updater: (prev: AppSnapshot) => AppSnapshot) => void;
  onSendRotationReminders: (
    schedule: RotationSchedule,
    slots: RotationSlot[]
  ) => Promise<void>;
  onOpenRotationSheet?: () => Promise<'opened' | 'demo_modal' | 'error'>;
  onSyncRotationSheet?: (direction: 'push' | 'pull') => Promise<void>;
  onApplyRotationSheetRows?: (rows: string[][]) => void;
  onSaveBudgetPolicy: (policy: MinistryBudgetPolicy) => void;
  onSaveOrgChartBundle: (bundle: OrgChartSaveBundle) => void;
  onOpenFinanceMode?: () => void;
  onToast: (message: string) => void;
}

/**
 * IA v2.1 1차 탭 '청년부' (전원 공용 상시 공동체 정보).
 * - [조직도] | [정기 순번표] | [목장 사역비] 1단 로컬 탭.
 */
export const DepartmentView: React.FC<DepartmentViewProps> = ({
  snapshot,
  activeTerm,
  currentMember,
  subTab,
  onChangeSubTab,
  onUpdateSnapshot,
  onSendRotationReminders,
  onOpenRotationSheet,
  onSyncRotationSheet,
  onApplyRotationSheetRows,
  onSaveBudgetPolicy,
  onSaveOrgChartBundle,
  onOpenFinanceMode,
  onToast,
}) => {
  const caps = getMemberEffectiveCapabilities(
    snapshot,
    activeTerm.id,
    currentMember.id
  );
  const canEditDept = caps.canManageAllEvents || caps.canManageTerm;
  const canEditRotations =
    canEditDept ||
    canEditMonthlyMeetings(snapshot, activeTerm.id, currentMember.id);

  return (
    <div className="space-y-2.5 md:space-y-4">
      <PageHeaderChrome
        title="청년부"
        badge={
          <span className="rounded-md bg-white/90 px-2 py-0.5 text-[11.5px] font-semibold text-[#6B7684] ring-1 ring-[#E2E7EE]">
            {activeTerm.name}
          </span>
        }
        tabs={
          <div className="w-full sm:w-auto sm:min-w-[380px]">
            <ResponsiveTabStrip
              variant="segment"
              equalWidth
              ariaLabel="청년부 공용 정보 전환"
              value={subTab}
              onChange={onChangeSubTab}
              items={[
                {
                  id: 'org',
                  label: '조직도',
                  icon: <Network className="h-3.5 w-3.5" />,
                },
                {
                  id: 'rotations',
                  label: '정기 순번표',
                  shortLabel: '순번표',
                  icon: <CalendarCheck2 className="h-3.5 w-3.5" />,
                },
                {
                  id: 'budget',
                  label: '목장 사역비',
                  shortLabel: '사역비',
                  icon: <Wallet className="h-3.5 w-3.5" />,
                },
              ]}
            />
          </div>
        }
      />

      {subTab === 'org' && (
        <OrgChartPanel
          snapshot={snapshot}
          activeTerm={activeTerm}
          currentMember={currentMember}
          canEdit={canEditDept || caps.canManageFinance}
          onSaveOrgChartBundle={onSaveOrgChartBundle}
          onOpenBudgetStatusTab={() => onChangeSubTab('budget')}
        />
      )}

      {subTab === 'rotations' && (
        <RotationSchedulePanel
          snapshot={snapshot}
          activeTerm={activeTerm}
          canEdit={canEditRotations}
          onUpdateSnapshot={onUpdateSnapshot}
          onSendRotationReminders={onSendRotationReminders}
          onOpenRotationSheet={onOpenRotationSheet}
          onSyncRotationSheet={onSyncRotationSheet}
          onApplyRotationSheetRows={onApplyRotationSheetRows}
          onToast={onToast}
        />
      )}

      {subTab === 'budget' && (
        <MinistryBudgetStatusPanel
          snapshot={snapshot}
          activeTerm={activeTerm}
          currentMember={currentMember}
          onSavePolicy={onSaveBudgetPolicy}
          onOpenFinanceMode={onOpenFinanceMode}
          onToast={onToast}
        />
      )}
    </div>
  );
};

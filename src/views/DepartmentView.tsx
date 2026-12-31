import React from 'react';
import { BookOpenText, CalendarCheck2, EyeOff, Network, Wallet } from 'lucide-react';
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
  canEditDepartmentBylaws,
  canEditMonthlyMeetings,
  canEditOrgChart,
  canManageOrgChartLock,
  getMemberEffectiveCapabilities,
  isOrgChartLocked,
} from '../utils/permissions';
import { OrgChartPanel, OrgChartSaveBundle } from '../components/OrgChartPanel';
import { RotationSchedulePanel } from '../components/RotationSchedulePanel';
import { MinistryBudgetStatusPanel } from '../components/MinistryBudgetStatusPanel';
import { BylawsPanel } from '../components/BylawsPanel';
import type { BylawsSavePayload } from '../components/BylawsModals';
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
  onToggleOrgChartLock?: (nextLocked: boolean) => void;
  onSaveBylaws: (payload: BylawsSavePayload) => void;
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
  onToggleOrgChartLock,
  onSaveBylaws,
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
  const orgLocked = isOrgChartLocked(snapshot);
  const canEditOrg = canEditOrgChart(snapshot, activeTerm.id, currentMember.id);
  const canManageOrgLock = canManageOrgChartLock(
    snapshot,
    activeTerm.id,
    currentMember.id
  );
  const canEditBylaws = canEditDepartmentBylaws(
    snapshot,
    activeTerm.id,
    currentMember.id
  );

  return (
    <div className="space-y-t5">
      <PageHeaderChrome
        title="청년부"
        tabs={
          <div className="w-full sm:w-auto sm:min-w-[420px]">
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
                  icon: orgLocked ? (
                    <EyeOff className="h-3.5 w-3.5" />
                  ) : (
                    <Network className="h-3.5 w-3.5" />
                  ),
                },
                {
                  id: 'rotations',
                  label: '순번표',
                  icon: <CalendarCheck2 className="h-3.5 w-3.5" />,
                },
                {
                  id: 'budget',
                  label: '사역비',
                  icon: <Wallet className="h-3.5 w-3.5" />,
                },
                {
                  id: 'bylaws',
                  label: '회칙',
                  icon: <BookOpenText className="h-3.5 w-3.5" />,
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
          canEdit={canEditOrg}
          canManageLock={canManageOrgLock}
          onSaveOrgChartBundle={onSaveOrgChartBundle}
          onToggleOrgChartLock={onToggleOrgChartLock}
          onOpenBudgetStatusTab={() => onChangeSubTab('budget')}
          onToast={onToast}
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

      {subTab === 'bylaws' && (
        <BylawsPanel
          bylaws={snapshot.bylaws}
          canEdit={canEditBylaws}
          onSaveBylaws={onSaveBylaws}
        />
      )}
    </div>
  );
};

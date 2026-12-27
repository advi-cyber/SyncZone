export interface User {
  id: string;
  name: string;
  email: string;
  jobTitle: string;
  avatarColor: string;
  activeWorkspaceId: string | null;
  onboardingCompleted: boolean;
  createdAt: string;
  updatedAt: string;
}

export type WorkspaceRole = 'OWNER' | 'ADMIN' | 'MEMBER';
export type InvitationRole = 'ADMIN' | 'MEMBER';
export type InvitationStatus = 'PENDING' | 'ACCEPTED' | 'REVOKED' | 'EXPIRED';
export type PlanTier = 'FREE' | 'PRO' | 'TEAM';
export type BillingCycle = 'monthly' | 'annual';
export type PlanCurrency = 'INR' | 'USD';

export interface PlanEntitlements {
  coreKanban: boolean;
  taskDependencies: boolean;
  blockerDetection: boolean;
  workloadBalancer: boolean;
  asyncStandups: boolean;
  decisionLog: boolean;
  deadlineRisks: boolean;
  customRetentionHistory: boolean;
  advancedAnalyticsExport: boolean;
  prioritySupport: boolean;
  advancedTeamControls: boolean;
  auditExport: boolean;
}

export interface PlanLimits {
  maxWorkspaces: number;
  maxMembersPerWorkspace: number;
  maxActiveProjects: number;
}

export interface PlanDefinition {
  id: PlanTier;
  name: string;
  tagline: string;
  monthlyPriceUSD: number;
  annualPriceUSD: number;
  monthlyPriceINR?: number;
  annualPriceINR?: number;
  limits: PlanLimits;
  entitlements?: PlanEntitlements;
  features: string[];
  highlighted?: boolean;
}

export interface BillingUsage {
  ownedWorkspaces: number;
  maxWorkspaces: number;
  members: number;
  pendingInvitations: number;
  reservedSeats: number;
  maxMembersPerWorkspace: number;
  activeProjects: number;
  archivedProjects: number;
  maxActiveProjects: number;
}

export interface BillingHistoryEvent {
  id: string;
  eventType: string;
  provider: string;
  plan: PlanTier;
  previousPlan: PlanTier | null;
  billingCycle: BillingCycle;
  amount: number;
  currency: PlanCurrency;
  status: string;
  isDemo: boolean;
  summary: string;
  actorName: string | null;
  createdAt: string;
}

export interface BillingOverview {
  workspaceId: string;
  workspaceName: string;
  subscription: {
    plan: PlanTier;
    effectivePlan: PlanTier;
    status: string;
    effectiveStatus: string;
    billingCycle: BillingCycle;
    provider: string;
    isDemo: boolean;
    isDegradedToFree: boolean;
    degradationReason: string | null;
    currentPeriodStart: string;
    currentPeriodEnd: string | null;
    cancelAtPeriodEnd: boolean;
    cancelledAt: string | null;
    gracePeriodEndsAt: string | null;
    planVersion: number;
    lastPaymentAt: string | null;
    lastPaymentAmount: number | null;
    lastPaymentCurrency: PlanCurrency | null;
  };
  entitlements: PlanEntitlements;
  usage: BillingUsage;
  provider: {
    activeProvider: 'demo' | 'razorpay' | 'none';
    mode: 'demo' | 'test' | 'live' | 'unconfigured';
    demoModeEnabled: boolean;
    razorpayConfigured: boolean;
    razorpayWebhookConfigured: boolean;
    razorpayMode: 'test' | 'live' | 'unconfigured';
  };
  plans: PlanDefinition[];
  history: BillingHistoryEvent[];
}

export interface WorkspaceSummary {
  id: string;
  name: string;
  slug: string;
  description: string;
  timezone?: string;
  ownerId: string;
  role: WorkspaceRole;
  plan: PlanTier;
  subscriptionStatus: string;
  memberCount: number;
  activeProjectCount: number;
  limits: PlanLimits;
  createdAt: string;
  updatedAt: string;
}

export interface WorkspaceMember {
  id: string;
  userId: string;
  name: string;
  email: string;
  jobTitle: string;
  avatarColor: string;
  role: WorkspaceRole;
  joinedAt: string;
}

export interface WorkspaceInvitation {
  id: string;
  workspaceId: string;
  email: string;
  role: InvitationRole;
  status: InvitationStatus;
  invitedByName: string;
  expiresAt: string;
  acceptedAt: string | null;
  revokedAt: string | null;
  createdAt: string;
}

export interface InvitationPreview {
  workspaceName: string;
  inviterName: string;
  email: string;
  role: InvitationRole;
  status: InvitationStatus;
  expiresAt: string;
}

export type ProjectPriority = 'LOW' | 'MEDIUM' | 'HIGH';
export type ProjectStatus = 'ACTIVE' | 'ARCHIVED';

export interface Project {
  id: string;
  workspaceId: string;
  name: string;
  description: string;
  priority: ProjectPriority;
  status: ProjectStatus;
  startDate: string | null;
  endDate: string | null;
  createdBy: string;
  memberIds: string[];
  createdAt: string;
  updatedAt: string;
}

export type TaskStatus = 'TODO' | 'IN_PROGRESS' | 'REVIEW' | 'DONE';
export type TaskPriority = 'LOW' | 'MEDIUM' | 'HIGH' | 'URGENT';

export interface TaskCounts {
  TODO: number;
  IN_PROGRESS: number;
  REVIEW: number;
  DONE: number;
}

export interface Task {
  id: string;
  workspaceId: string;
  projectId: string;
  title: string;
  description: string;
  status: TaskStatus;
  priority: TaskPriority;
  assigneeId: string | null;
  assignee: {
    id: string;
    name: string;
    email: string;
    avatarColor: string;
  } | null;
  dueDate: string | null;
  createdBy: string;
  creatorName: string;
  openBlockerCount?: number;
  position: number;
  createdAt: string;
  updatedAt: string;
}

export interface TaskComment {
  id: string;
  workspaceId: string;
  projectId: string;
  taskId: string;
  content: string;
  author: {
    id: string | null;
    name: string;
    avatarColor: string;
  };
  mentions: Array<{
    id: string;
    name: string;
    avatarColor: string;
  }>;
  createdAt: string;
  updatedAt: string;
}

export interface DependencyTaskItem {
  id: string;
  taskId: string;
  title: string;
  status: TaskStatus;
  priority: TaskPriority;
  dueDate: string | null;
  createdAt: string;
}

export interface TaskDependencies {
  taskId: string;
  prerequisites: DependencyTaskItem[];
  dependents: DependencyTaskItem[];
  incompletePrerequisiteCount: number;
  isBlocked: boolean;
}

export type BlockerStatus = 'OPEN' | 'RESOLVED';
export type BlockerSeverity = 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';

export interface BlockerUser {
  id: string | null;
  name: string;
  avatarColor: string;
}

export interface BlockerItem {
  id: string;
  workspaceId: string;
  projectId: string;
  projectName: string;
  projectStatus: ProjectStatus;
  taskId: string;
  taskTitle: string;
  taskStatus: TaskStatus;
  taskPriority: TaskPriority;
  taskCreatedBy: string | null;
  taskAssignee: BlockerUser | null;
  reason: string;
  severity: BlockerSeverity;
  status: BlockerStatus;
  reportedBy: BlockerUser;
  resolvedBy: BlockerUser | null;
  resolvedAt: string | null;
  resolutionNote: string;
  durationMs: number;
  createdAt: string;
  updatedAt: string;
}

export interface WorkspaceBlockersResponse {
  blockers: BlockerItem[];
  summary: {
    openCount: number;
    criticalCount: number;
    resolvedCount: number;
  };
}

export type WorkloadLevel = 'OVERLOADED' | 'BALANCED' | 'UNDERUTILIZED';

export interface WorkloadFormula {
  priorityWeights: Record<TaskPriority, number>;
  statusBonuses: Record<TaskStatus, number>;
  overdueBonus: number;
  dueSoonBonus: number;
  dueSoonWindowDays: number;
  openBlockerBonus: number;
  overloadedAbsoluteThreshold: number;
  overloadedDeltaAboveAverage: number;
  overloadedMinWithDelta: number;
  underutilizedDeltaBelowAverage: number;
  underutilizedAbsoluteMax: number;
  timezoneNote: string;
}

export interface TaskScoreBreakdown {
  base: number;
  statusBonus: number;
  dueBonus: number;
  blockerBonus: number;
  total: number;
  isOverdue: boolean;
  isDueSoon: boolean;
  openBlockerCount: number;
}

export interface WorkloadTaskSummary {
  id: string;
  projectId: string;
  projectName: string;
  title: string;
  status: TaskStatus;
  priority: TaskPriority;
  dueDate: string | null;
  score: number;
  scoreBreakdown: TaskScoreBreakdown;
  incompletePrerequisiteCount: number;
  updatedAt: string;
}

export interface MemberWorkload {
  userId: string;
  name: string;
  jobTitle: string;
  avatarColor: string;
  role: WorkspaceRole;
  activeScore: number;
  level: WorkloadLevel;
  reasons: string[];
  activeTaskCount: number;
  inProgressCount: number;
  completedCount: number;
  overdueCount: number;
  dueSoonCount: number;
  blockedTaskCount: number;
  highPriorityCount: number;
  activeTasks: WorkloadTaskSummary[];
}

export interface WorkloadRecommendation {
  id: string;
  task: WorkloadTaskSummary;
  fromMember: {
    id: string;
    name: string;
    avatarColor: string;
    activeScore: number;
    projectedScore: number;
  };
  toMember: {
    id: string;
    name: string;
    avatarColor: string;
    activeScore: number;
    projectedScore: number;
  };
  scoreTransferred: number;
  reasons: string[];
}

export interface WorkloadOverview {
  scope: {
    type: 'WORKSPACE' | 'PROJECT';
    projectId: string | null;
    projectName: string | null;
  };
  formula: WorkloadFormula;
  summary: {
    memberCount: number;
    totalActiveTasks: number;
    unassignedActiveTasks: number;
    totalActiveScore: number;
    teamAverageScore: number;
    overloadedCount: number;
    balancedCount: number;
    underutilizedCount: number;
  };
  members: MemberWorkload[];
  recommendations: WorkloadRecommendation[];
  generatedAt: string;
}

export interface StandupUser {
  id: string | null;
  name: string;
  jobTitle: string;
  avatarColor: string;
  role?: WorkspaceRole;
}

export interface StandupEntry {
  id: string;
  workspaceId: string;
  standupDate: string;
  timezone: string;
  yesterday: string;
  today: string;
  blockers: string;
  author: StandupUser;
  createdAt: string;
  updatedAt: string;
}

export interface StandupDashboard {
  date: string;
  todayDate: string;
  timezone: string;
  summary: {
    totalMembers: number;
    submittedCount: number;
    missingCount: number;
    blockerCount: number;
  };
  entries: StandupEntry[];
  missingMembers: StandupUser[];
  mySubmission: StandupEntry | null;
}

export interface StandupHistoryDay {
  date: string;
  timezone: string;
  submittedCount: number;
  blockerCount: number;
  entries: StandupEntry[];
}

export type DecisionStatus = 'ACTIVE' | 'SUPERSEDED';

export interface DecisionUser {
  id: string | null;
  name: string;
  avatarColor: string;
}

export interface DecisionRevision {
  version: number;
  title: string;
  context: string;
  optionsConsidered: string;
  finalDecision: string;
  reasoning: string;
  status: DecisionStatus;
  projectId: string | null;
  projectName: string | null;
  editedBy: DecisionUser;
  editedAt: string;
}

export interface DecisionItem {
  id: string;
  workspaceId: string;
  projectId: string | null;
  projectName: string | null;
  title: string;
  context: string;
  optionsConsidered: string;
  finalDecision: string;
  reasoning: string;
  status: DecisionStatus;
  version: number;
  createdBy: DecisionUser;
  updatedBy: DecisionUser;
  revisionCount: number;
  revisions?: DecisionRevision[];
  createdAt: string;
  updatedAt: string;
}

export type RiskLevel = 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW';

export interface RiskRules {
  overdueBonus: number;
  dueTodayBonus: number;
  dueSoonBonus: number;
  dueSoonWindowDays: number;
  openBlockerBonus: number;
  incompleteDependencyBonus: number;
  urgentPriorityBonus: number;
  highPriorityBonus: number;
  todoUrgentWindowBonus: number;
  criticalThreshold: number;
  highThreshold: number;
  mediumThreshold: number;
}

export interface TaskRiskItem {
  taskId: string;
  projectId: string;
  projectName: string;
  title: string;
  status: TaskStatus;
  priority: TaskPriority;
  dueDate: string | null;
  dueDateKey: string | null;
  daysUntilDue: number | null;
  assignee: {
    id: string;
    name: string;
    avatarColor: string;
  } | null;
  openBlockerCount: number;
  incompletePrerequisiteCount: number;
  score: number;
  level: RiskLevel;
  reasons: string[];
}

export interface RiskOverview {
  timezone: string;
  todayDate: string;
  rules: RiskRules;
  summary: {
    totalActiveTasks: number;
    onTrackCount: number;
    criticalCount: number;
    highCount: number;
    mediumCount: number;
    lowCount: number;
  };
  risks: TaskRiskItem[];
  generatedAt: string;
}

export type ActivityAction =
  | 'PROJECT_CREATED'
  | 'PROJECT_UPDATED'
  | 'PROJECT_ARCHIVED'
  | 'PROJECT_RESTORED'
  | 'TASK_CREATED'
  | 'TASK_UPDATED'
  | 'TASK_STATUS_CHANGED'
  | 'TASK_ASSIGNED'
  | 'TASK_DELETED'
  | 'COMMENT_ADDED'
  | 'COMMENT_DELETED'
  | 'DEPENDENCY_ADDED'
  | 'DEPENDENCY_REMOVED'
  | 'BLOCKER_REPORTED'
  | 'BLOCKER_UPDATED'
  | 'BLOCKER_RESOLVED';

export interface ActivityLogItem {
  id: string;
  workspaceId: string;
  projectId: string;
  taskId: string | null;
  actor: {
    id: string | null;
    name: string;
    avatarColor: string;
  };
  action: ActivityAction;
  entityType: 'PROJECT' | 'TASK' | 'COMMENT' | 'DEPENDENCY' | 'BLOCKER';
  entityId: string;
  summary: string;
  metadata: Record<string, string | number | boolean | null>;
  createdAt: string;
}

export type NotificationType =
  | 'TASK_ASSIGNED'
  | 'TASK_UPDATED'
  | 'COMMENT_ADDED'
  | 'MENTION'
  | 'PROJECT_UPDATED'
  | 'BLOCKER_REPORTED'
  | 'BLOCKER_RESOLVED'
  | 'STANDUP_SUBMITTED'
  | 'DECISION_RECORDED'
  | 'DEADLINE_RISK';

export interface NotificationItem {
  id: string;
  workspaceId: string;
  type: NotificationType;
  title: string;
  message: string;
  projectId: string | null;
  taskId: string | null;
  actor: {
    id: string | null;
    name: string;
    avatarColor: string;
  };
  isRead: boolean;
  readAt: string | null;
  createdAt: string;
}

export interface SocketEventEnvelope<T = unknown> {
  eventId: string;
  occurredAt: string;
  workspaceId: string;
  projectId?: string;
  actorId?: string;
  data: T;
}

export type SocketConnectionStatus =
  | 'disconnected'
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  | 'error';

export interface ApiSuccessResponse<T> {
  success: true;
  message?: string;
  data: T;
}

export interface ApiFieldError {
  field: string;
  message: string;
}

export interface ApiErrorResponse {
  success: false;
  error: {
    code: string;
    message: string;
    details?: ApiFieldError[];
  };
}

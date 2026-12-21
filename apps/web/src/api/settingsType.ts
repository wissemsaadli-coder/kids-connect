export interface Settings {
  maintenanceMode: boolean;
  parentSignupOpen: boolean;
  teacherSignupOpen: boolean;
  loginMaxAttempts: number;
  loginLockMinutes: number;
  maxParentsPerChild: number;
  uploadMaxMb: number;
  defaultMaxScore: number;
  homePostsRequireApproval: boolean;
  teacherDocumentsRetentionDays: number;
  messagingEnabled: boolean;
  rewardsEnabled: boolean;
  twoFactorRequired: boolean;
  directorSignupOpen: boolean;
}

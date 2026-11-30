export type PrimaryCard = '' | 'cib' | 'hsbc';
export interface WorkspacePreferences {
  primaryBank: string;
  secondaryBank: string;
  primaryCard: PrimaryCard;
}

const key = 'budget-control-workspace-preferences';
export function readWorkspacePreferences(): WorkspacePreferences {
  try {
    const data = JSON.parse(localStorage.getItem(key) ?? '{}');
    return {
      primaryBank: typeof data?.primaryBank === 'string' ? data.primaryBank : '',
      secondaryBank: typeof data?.secondaryBank === 'string' ? data.secondaryBank : '',
      primaryCard: data?.primaryCard === 'cib' || data?.primaryCard === 'hsbc' ? data.primaryCard : '',
    };
  } catch {
    return { primaryBank: '', secondaryBank: '', primaryCard: '' };
  }
}
export function saveWorkspacePreferences(preferences: WorkspacePreferences) {
  localStorage.setItem(key, JSON.stringify(preferences));
}

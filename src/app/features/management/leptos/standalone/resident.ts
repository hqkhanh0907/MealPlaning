import type { ManagementLease } from './data';
import type { ManagementPanel } from './panel';

let resident: { lease: ManagementLease; panel: ManagementPanel } | null = null;
export function retainManagement(lease: ManagementLease, panel: ManagementPanel): void {
  if (resident && resident.panel !== panel) resident.panel.dispose();
  resident = { lease, panel };
}
export function releaseManagement(panel: ManagementPanel): void {
  if (resident?.panel === panel) resident = null;
}
export function retainedManagement(binding?: string | null): ManagementPanel | null {
  if (!resident) return null;
  const { lease, panel } = resident;
  if (
    !lease.isCurrent() ||
    (binding !== undefined && binding !== JSON.stringify([lease.ownerId, lease.generation]))
  ) {
    panel.dispose();
    return null;
  }
  return panel;
}

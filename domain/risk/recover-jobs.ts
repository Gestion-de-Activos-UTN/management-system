import type { Payload } from 'payload'

/**
 * Startup recovery assumes this process is the only worker; never release another live worker.
 * A process with PAYLOAD_DISABLE_JOBS=1 (tests, scripts) runs no jobs, so whatever is processing
 * belongs to the live app: releasing an «ai» job there would pay for its requests twice.
 */
export async function recoverJobsOnStartup(payload: Payload) {
  if (process.env.SIAM_JOB_RECOVERY_ON_START === '0') return
  if (process.env.PAYLOAD_DISABLE_JOBS === '1') return
  // AUDIT: this action must emit an AuditLogs entry (recovery of abandoned risk/maintenance/ai jobs)
  // TODO(audit-feature): wire into domain/audit/builder.ts::addAuditEvent once AuditLog write path exists
  await payload.update({
    collection: 'payload-jobs',
    where: {
      and: [{ queue: { in: ['risk', 'maintenance', 'ai'] } }, { processing: { equals: true } }],
    },
    data: { processing: false },
    overrideAccess: true,
  })
}

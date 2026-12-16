import type { Endpoint } from 'payload'
import { canDo } from '@/access/rbac/permissions'
import { getTenantContext } from '@/access/tenant/resolveTenantContext'
import { voteAiExplanation } from '@/domain/ai/ai-feedback'
import { adminErrorResponse } from '@/domain/organizations/admin-actions'
import { organizationFeatures } from '@/domain/subscriptions/features'
import { withTransaction } from '@/domain/with-transaction'
import { AiFeedbackSchema } from '@/modules/risk/schema'

const json = (body: unknown, status = 200) => Response.json(body, { status })

/**
 * 👍/👎 on an AI explanation (docs/ai-layer.md §9): anyone in the organization who can read the
 * deficiency index. Platform admins visiting an organization do not vote: the votes measure what
 * the organization's people think of the text.
 */
export const aiFeedbackEndpoint: Endpoint = {
  path: '/v1/risk/explanations/:id/feedback',
  method: 'post',
  handler: async req => {
    try {
      const ctx = await getTenantContext(req)
      if (!ctx?.isActive) return json({ error: 'unauthenticated' }, 401)
      if (ctx.isPlatformAdmin) return json({ error: 'forbidden' }, 403)
      if (!ctx.organizationId) return json({ error: 'organization_context_required' }, 400)
      if (!canDo(ctx.role, 'risk-evaluations', 'read', ctx.organizationId))
        return json({ error: 'forbidden' }, 403)
      if (!(await organizationFeatures(req, ctx.organizationId)).risk_score)
        return json({ error: 'feature_disabled' }, 403)
      const parsed = AiFeedbackSchema.safeParse(await req.json!().catch(() => ({})))
      if (!parsed.success)
        return json({ error: 'invalid_feedback', issues: parsed.error.issues }, 400)
      const id = String(req.routeParams?.id ?? '')
      const vote = await withTransaction(req.payload, req, txReq =>
        voteAiExplanation(txReq, ctx, id, parsed.data)
      )
      return json(vote)
    } catch (error) {
      return adminErrorResponse(error)
    }
  },
}

import { Play, Plus, Trash2, Zap } from 'lucide-react';
import { useState } from 'react';
import { useBusiness } from '../../app/businessContext.js';
import { apiRequest } from '../../lib/apiClient.js';
import { useResource } from '../../shared/lib/useResource.js';
import { Badge } from '../../shared/ui/Badge.jsx';
import { Button } from '../../shared/ui/Button.jsx';
import { Card, PageHeader } from '../../shared/ui/Card.jsx';
import { EmptyState, ErrorState, Skeleton } from '../../shared/ui/states.jsx';
import { td, th, tr } from '../../shared/ui/table.js';
import { useToast } from '../../shared/ui/Toast.jsx';
import { describeAuthError } from '../auth/authErrors.js';

export default function AutomationsPage() {
  const { business } = useBusiness();
  const { toast } = useToast();
  const [busy, setBusy] = useState(false);
  const rulesRes = useResource(`automations:${business.id}`, (signal) =>
    apiRequest(`/businesses/${business.id}/automations`, { signal }),
  );
  const historyRes = useResource(`automations-hist:${business.id}`, (signal) =>
    apiRequest(`/businesses/${business.id}/automations/history`, { signal }),
  );

  const installTemplate = async (tpl) => {
    setBusy(true);
    try {
      await apiRequest(`/businesses/${business.id}/automations`, {
        method: 'POST',
        body: {
          name: tpl.name,
          description: tpl.description,
          triggerEvent: tpl.triggerEvent,
          conditions: tpl.conditions,
          actions: tpl.actions,
          cooldownMinutes: tpl.cooldownMinutes,
          enabled: true,
          dryRun: false,
        },
      });
      toast({ title: 'Automation enabled', body: tpl.name });
      rulesRes.reload();
    } catch (err) {
      toast({ title: describeAuthError(err).message, tone: 'error' });
    } finally {
      setBusy(false);
    }
  };

  const toggleRule = async (rule, field) => {
    try {
      await apiRequest(`/businesses/${business.id}/automations/${rule.id}`, {
        method: 'PATCH',
        body: { [field]: !rule[field] },
      });
      rulesRes.reload();
    } catch (err) {
      toast({ title: describeAuthError(err).message, tone: 'error' });
    }
  };

  const removeRule = async (rule) => {
    try {
      await apiRequest(`/businesses/${business.id}/automations/${rule.id}`, { method: 'DELETE' });
      toast({ title: 'Automation removed', body: rule.name });
      rulesRes.reload();
    } catch (err) {
      toast({ title: describeAuthError(err).message, tone: 'error' });
    }
  };

  const runDryTest = async (rule) => {
    try {
      await apiRequest(`/businesses/${business.id}/automations/trigger`, {
        method: 'POST',
        body: {
          triggerEvent: rule.triggerEvent,
          eventKey: `manual-test-${rule.id}-${Date.now()}`,
          context: { stockQty: 2, paymentStatus: 'pending', orderTotal: 2500, hasConsent: true },
        },
      });
      toast({ title: 'Rule test triggered', body: rule.name });
      historyRes.reload();
    } catch (err) {
      toast({ title: describeAuthError(err).message, tone: 'error' });
    }
  };

  return (
    <>
      <PageHeader
        title="Automations"
        desc="Visual WHEN → IF → THEN workflows with cooldowns, dry-run safety, and execution history (Asia/Dhaka)."
      />

      {rulesRes.status === 'loading' && (
        <Card>
          <Skeleton className="m-5 h-48" />
        </Card>
      )}
      {rulesRes.status === 'error' && (
        <Card>
          <ErrorState
            body="Automations could not be loaded."
            action={<Button onClick={rulesRes.reload}>Try again</Button>}
          />
        </Card>
      )}

      {rulesRes.status === 'ready' && (
        <div className="space-y-6">
          <Card className="p-5">
            <h2 className="font-display text-[17px] font-semibold">Active rules</h2>
            {rulesRes.data.rules.length === 0 ? (
              <EmptyState
                icon={<Zap />}
                title="No automation rules yet"
                body="Install one of the verified templates below to automate notifications, tasks, and follow-ups."
              />
            ) : (
              <div className="mt-3 overflow-x-auto">
                <table className="w-full">
                  <thead>
                    <tr>
                      <th className={th}>Rule</th>
                      <th className={th}>WHEN (Trigger)</th>
                      <th className={th}>Mode</th>
                      <th className={th}>Status</th>
                      <th className={th}>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rulesRes.data.rules.map((r) => (
                      <tr key={r.id} className={tr}>
                        <td className={td}>
                          <div className="font-medium">{r.name}</div>
                          {r.description && (
                            <div className="text-[12px] text-muted">{r.description}</div>
                          )}
                        </td>
                        <td className={td}>
                          <code className="text-[12px]">{r.triggerEvent}</code>
                        </td>
                        <td className={td}>
                          <Badge tone={r.dryRun ? 'warning' : 'neutral'}>
                            {r.dryRun ? 'Dry-run' : 'Live'}
                          </Badge>
                        </td>
                        <td className={td}>
                          <Badge tone={r.enabled ? 'success' : 'neutral'}>
                            {r.enabled ? 'Enabled' : 'Paused'}
                          </Badge>
                        </td>
                        <td className={td}>
                          <div className="flex flex-wrap gap-1.5">
                            <Button size="xs" onClick={() => toggleRule(r, 'enabled')}>
                              {r.enabled ? 'Pause' : 'Enable'}
                            </Button>
                            <Button size="xs" onClick={() => toggleRule(r, 'dryRun')}>
                              {r.dryRun ? 'Go live' : 'Dry-run'}
                            </Button>
                            <Button size="xs" icon={<Play />} onClick={() => runDryTest(r)}>
                              Test
                            </Button>
                            <Button
                              size="xs"
                              variant="danger"
                              icon={<Trash2 />}
                              aria-label={`Delete ${r.name}`}
                              onClick={() => removeRule(r)}
                            />
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>

          <Card className="p-5">
            <h2 className="font-display text-[17px] font-semibold">Starter templates</h2>
            <p className="mt-0.5 text-[13px] text-muted">
              One-click templates with built-in cooldown and duplicate protection.
            </p>
            <div className="mt-4 grid gap-3 md:grid-cols-2">
              {rulesRes.data.templates.map((tpl) => (
                <div
                  key={tpl.key}
                  className="flex items-start justify-between gap-3 rounded-ui border border-line bg-bg p-4"
                >
                  <div>
                    <div className="font-medium text-[14px]">{tpl.name}</div>
                    <p className="mt-0.5 text-[12px] text-muted">{tpl.description}</p>
                    <p className="mt-1.5 font-mono text-[11px] text-muted">
                      WHEN {tpl.triggerEvent}
                    </p>
                  </div>
                  <Button
                    size="xs"
                    variant="primary"
                    icon={<Plus />}
                    disabled={busy}
                    onClick={() => installTemplate(tpl)}
                  >
                    Add
                  </Button>
                </div>
              ))}
            </div>
          </Card>

          {historyRes.status === 'ready' && historyRes.data.runs.length > 0 && (
            <Card className="p-5">
              <h2 className="font-display text-[17px] font-semibold">Recent execution history</h2>
              <div className="mt-3 overflow-x-auto">
                <table className="w-full">
                  <thead>
                    <tr>
                      <th className={th}>Rule</th>
                      <th className={th}>Event key</th>
                      <th className={th}>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {historyRes.data.runs.slice(0, 15).map((run) => (
                      <tr key={run.id} className={tr}>
                        <td className={td}>{run.ruleName}</td>
                        <td className={td}>
                          <code className="text-[12px]">{run.eventKey}</code>
                        </td>
                        <td className={td}>
                          <Badge tone={run.status === 'executed' ? 'success' : 'neutral'}>
                            {run.status}
                          </Badge>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          )}
        </div>
      )}
    </>
  );
}

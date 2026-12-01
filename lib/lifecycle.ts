import { createHash, randomUUID } from "node:crypto";
import type {
  IHookFunctions,
  IWebhookFunctions,
  ICredentialDataDecryptedObject,
} from "n8n-workflow";
import { api, ApiFailure, id, remove, scope } from "./api";
import { seal } from "./signature";
export interface Registration {
  callback: string;
  fingerprint: string;
  scope: string;
  marker: string;
  endpointId?: string;
  ruleId?: string;
  encryptedSecret?: string;
  incomplete?: boolean;
}
export function registrations(
  ctx: IHookFunctions | IWebhookFunctions
): Record<string, Registration> {
  const data = ctx.getWorkflowStaticData("node");
  if (!data.gnoPulseRegistrations) data.gnoPulseRegistrations = {};
  return data.gnoPulseRegistrations as unknown as Record<string, Registration>;
}
function canonical(v: unknown): string {
  if (Array.isArray(v)) return "[" + v.map(canonical).join(",") + "]";
  if (v && typeof v === "object")
    return (
      "{" +
      Object.entries(v)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([k, x]) => JSON.stringify(k) + ":" + canonical(x))
        .join(",") +
      "}"
    );
  return JSON.stringify(v);
}
function configuration(ctx: IHookFunctions) {
  const callback = ctx.getNodeWebhookUrl("default");
  if (typeof callback !== "string") throw new Error("n8n must provide a public HTTPS callback");
  const u = new URL(callback);
  if (u.protocol !== "https:" || u.username || u.password || u.hash)
    throw new Error("Configure n8n with a public HTTPS webhook URL");
  const template = String(ctx.getNodeParameter("template", "address_activity"));
  if (!/^[a-z][a-z0-9_]{0,99}$/.test(template)) throw new Error("Invalid template name");
  const raw = ctx.getNodeParameter("params", "{}");
  let params: unknown;
  try {
    params = typeof raw === "string" ? JSON.parse(raw) : raw;
  } catch {
    throw new Error("Template parameters must be a JSON object");
  }
  if (
    !params ||
    Array.isArray(params) ||
    typeof params !== "object" ||
    canonical(params).length > 16000
  )
    throw new Error("Template parameters must be a bounded JSON object");
  return {
    callback,
    template,
    params: params as object,
    fingerprint: createHash("sha256")
      .update(canonical({ callback, template, params }))
      .digest("hex"),
  };
}
const slot = (callback: string) => createHash("sha256").update(callback).digest("hex");
function sameScope(reg: Registration, c: ICredentialDataDecryptedObject) {
  if (reg.scope !== scope(c))
    throw new Error("Deactivate using the previous network/key before changing the credential");
}
async function cleanup(ctx: IHookFunctions, reg: Registration) {
  sameScope(reg, await ctx.getCredentials("gnoPulseApi"));
  if (reg.incomplete && !reg.endpointId)
    throw new Error(
      `Activation outcome is uncertain. Inspect owned resources with description ${reg.marker} before resetting this trigger.`
    );
  if (reg.ruleId) await remove(ctx, "/events/rules/" + id(reg.ruleId) + "/delete");
  if (reg.endpointId) {
    await remove(ctx, "/events/endpoints/" + id(reg.endpointId) + "/delete");
    // Endpoint deletion serializes behind any in-flight rule creation and disables its rules.
    // Reconcile only this registration's random marker and exact owned endpoint target.
    const rows = (await api(ctx, "GET", "/events/rules")).data;
    if (!Array.isArray(rows)) throw new Error("Cannot confirm rule cleanup");
    for (const row of rows) {
      if (
        row.name === reg.marker &&
        Array.isArray(row.actions) &&
        row.actions.some((a: { endpoint_id?: string }) => a.endpoint_id === reg.endpointId)
      )
        await remove(ctx, "/events/rules/" + id(row.id) + "/delete");
    }
  }
}
export async function check(ctx: IHookFunctions) {
  const cfg = configuration(ctx),
    reg = registrations(ctx)[slot(cfg.callback)];
  if (!reg) return false;
  sameScope(reg, await ctx.getCredentials("gnoPulseApi"));
  if (
    reg.incomplete ||
    !reg.ruleId ||
    !reg.endpointId ||
    !reg.encryptedSecret ||
    reg.fingerprint !== cfg.fingerprint
  )
    return false;
  try {
    const endpoint = (await api(ctx, "GET", "/events/endpoints/" + id(reg.endpointId))).data;
    const rule = (await api(ctx, "GET", "/events/rules/" + id(reg.ruleId))).data;
    return (
      endpoint.url === cfg.callback &&
      !!endpoint.enabled &&
      !!rule.enabled &&
      rule.template === cfg.template &&
      canonical(rule.template_params) === canonical(cfg.params) &&
      Array.isArray(rule.actions) &&
      rule.actions.length === 1 &&
      rule.actions[0].kind === "webhook" &&
      rule.actions[0].endpoint_id === reg.endpointId
    );
  } catch (e) {
    if (e instanceof ApiFailure && e.status === 404) return false;
    throw e;
  }
}
export async function create(ctx: IHookFunctions) {
  const cfg = configuration(ctx),
    all = registrations(ctx),
    key = slot(cfg.callback),
    credentials = await ctx.getCredentials("gnoPulseApi");
  if (all[key]) {
    await cleanup(ctx, all[key]);
    delete all[key];
  }
  if (Object.keys(all).length >= 2)
    throw new Error(
      "Two callback registrations are already retained. Clean up old callback URLs before adding another."
    );
  const reg: Registration = {
    callback: cfg.callback,
    fingerprint: cfg.fingerprint,
    scope: scope(credentials),
    marker: "n8n:" + randomUUID(),
    incomplete: true,
  };
  all[key] = reg;
  try {
    const ep = (
      await api(ctx, "POST", "/events/endpoints", { url: cfg.callback, description: reg.marker })
    ).data;
    if (typeof ep?.id === "string") reg.endpointId = id(ep.id);
    if (!reg.endpointId || typeof ep.secret !== "string" || !ep.secret)
      throw new Error("Endpoint secret unavailable");
    reg.encryptedSecret = seal(ep.secret, String(credentials.apiKey), reg.endpointId);
    const rule = (
      await api(ctx, "POST", "/events/rules", {
        name: reg.marker,
        template: cfg.template,
        params: cfg.params,
        actions: [{ kind: "webhook", endpoint_id: reg.endpointId }],
      })
    ).data;
    reg.ruleId = id(rule.id);
    delete reg.incomplete;
    return true;
  } catch (error) {
    if (!reg.endpointId && error instanceof ApiFailure && error.status >= 400 && error.status < 500)
      delete all[key];
    // Preserve ids and encrypted secret for deletion/reconciliation; never retry an uncertain POST.
    throw new Error(
      `Activation incomplete. Deactivate this trigger to clean up tracked resources. Registration ${reg.marker}.${error instanceof ApiFailure ? ` HTTP ${error.status}.` : ""}`
    );
  }
}
export async function destroy(ctx: IHookFunctions) {
  const cfg = configuration(ctx),
    all = registrations(ctx),
    key = slot(cfg.callback),
    reg = all[key];
  if (!reg) return true;
  await cleanup(ctx, reg);
  delete all[key];
  return true;
}

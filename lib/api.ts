import { createHash } from "node:crypto";
import type {
  IHookFunctions,
  IWebhookFunctions,
  IExecuteFunctions,
  ICredentialDataDecryptedObject,
} from "n8n-workflow";
export type Context = IHookFunctions | IWebhookFunctions | IExecuteFunctions;
export class ApiFailure extends Error {
  constructor(public status: number) {
    super(
      `GnoPulse API request failed (HTTP ${status}). Inspect your key, plan and resource state before retrying.`
    );
  }
}
export function base(credentials: ICredentialDataDecryptedObject): string {
  if (credentials.network !== "mainnet" && credentials.network !== "onyx")
    throw new Error("Select Mainnet or Onyx");
  return "https://gnopulse.xyz" + (credentials.network === "onyx" ? "/onyx" : "");
}
export function scope(credentials: ICredentialDataDecryptedObject): string {
  if (typeof credentials.apiKey !== "string" || !credentials.apiKey)
    throw new Error("GnoPulse API key required");
  return createHash("sha256")
    .update(base(credentials) + "\0" + credentials.apiKey)
    .digest("hex");
}
export async function api(
  ctx: Context,
  method: "GET" | "POST",
  path: string,
  body?: object,
  qs?: Record<string, string | number>
) {
  if (
    !path.startsWith("/") ||
    path.includes("..") ||
    path.includes("?") ||
    path.includes("#") ||
    path.includes("\\")
  )
    throw new Error("Invalid API resource");
  const credentials = await ctx.getCredentials("gnoPulseApi");
  base(credentials);
  let response;
  try {
    response = await ctx.helpers.httpRequestWithAuthentication.call(ctx, "gnoPulseApi", {
      method,
      url: base(credentials) + "/api/v2" + path,
      qs,
      body,
      json: true,
      timeout: 15000,
      disableFollowRedirect: true,
    });
  } catch (e) {
    const err = e as {
      statusCode?: number;
      httpCode?: string;
      response?: { statusCode?: number; status?: number };
    };
    const status = Number(
      err.statusCode || err.httpCode || err.response?.statusCode || err.response?.status || 0
    );
    // Do not propagate request objects, authorization headers or arbitrary response bodies.
    throw new ApiFailure(status);
  }
  if (
    !response ||
    typeof response !== "object" ||
    Array.isArray(response) ||
    response.error ||
    !("data" in response)
  )
    throw new ApiFailure(502);
  return response;
}
export const id = (value: string) => {
  if (!/^(?:end|rul)_[a-zA-Z0-9]+$/.test(value)) throw new Error("Invalid stored resource id");
  return value;
};
export async function remove(ctx: Context, path: string) {
  try {
    await api(ctx, "POST", path, {});
  } catch (e) {
    if (!(e instanceof ApiFailure && e.status === 404)) throw e;
  }
}

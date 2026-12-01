import type {
  INodeType,
  INodeTypeDescription,
  IWebhookFunctions,
  IWebhookResponseData,
  IHookFunctions,
  IDataObject,
} from "n8n-workflow";
import { NodeConnectionTypes } from "n8n-workflow";
import { registrations, check, create, destroy } from "../../lib/lifecycle";
import { scope } from "../../lib/api";
import { verify, unseal } from "../../lib/signature";
export class GnoPulseTrigger implements INodeType {
  description: INodeTypeDescription = {
    displayName: "GnoPulse Trigger",
    name: "gnoPulseTrigger",
    icon: "file:gnopulse.svg",
    group: ["trigger"],
    version: 1,
    description: "Receive verified GnoPulse events",
    defaults: { name: "GnoPulse Trigger" },
    inputs: [],
    outputs: [NodeConnectionTypes.Main],
    credentials: [{ name: "gnoPulseApi", required: true }],
    webhooks: [
      { name: "default", httpMethod: "POST", responseMode: "onReceived", path: "gnopulse" },
    ],
    properties: [
      {
        displayName: "Include Synthetic Test Events",
        name: "includeTests",
        type: "boolean",
        default: false,
        description:
          "Whether a verified built-in endpoint test should start the workflow. Leave off for workflows with real side effects.",
      },
      {
        displayName: "Template",
        name: "template",
        type: "string",
        default: "address_activity",
        required: true,
        description: "Name from GET /api/v2/events/templates",
      },
      {
        displayName: "Template Parameters",
        name: "params",
        type: "json",
        default: "{}",
        required: true,
        description: "Use decimal strings for large raw amounts",
      },
      {
        displayName:
          "Activation creates an endpoint and rule using this credential. Deactivation deletes them. Downstream effects must deduplicate by delivery.id.",
        name: "notice",
        type: "notice",
        default: "",
      },
    ],
  };
  webhookMethods = {
    default: {
      async checkExists(this: IHookFunctions) {
        return check(this);
      },
      async create(this: IHookFunctions) {
        return create(this);
      },
      async delete(this: IHookFunctions) {
        return destroy(this);
      },
    },
  };
  async webhook(this: IWebhookFunctions): Promise<IWebhookResponseData> {
    const reject = (status: number) => {
      this.getResponseObject()
        .status(status)
        .send(status === 401 ? "Unauthorized" : "Webhook unavailable")
        .end();
      return { noWebhookResponse: true };
    };
    const request = this.getRequestObject();
    try {
      if (!request.rawBody && typeof request.readRawBody === "function")
        await request.readRawBody();
    } catch {
      return reject(503);
    }
    const raw = request.rawBody;
    if (!Buffer.isBuffer(raw) || raw.length > 1048576) return reject(401);
    const headers = this.getHeaderData();
    const credentials = await this.getCredentials("gnoPulseApi");
    let candidate,
      unavailable = false;
    try {
      const all = Object.values(registrations(this));
      if (all.length > 2) return reject(503);
      for (const reg of all) {
        if (
          reg.incomplete ||
          reg.scope !== scope(credentials) ||
          !reg.endpointId ||
          !reg.encryptedSecret ||
          !reg.ruleId
        )
          continue;
        try {
          const secret = unseal(reg.encryptedSecret, String(credentials.apiKey), reg.endpointId);
          if (
            verify(secret, headers["x-gnopulse-timestamp"], headers["x-gnopulse-signature"], raw)
          ) {
            candidate = reg;
            break;
          }
        } catch {
          unavailable = true;
        }
      }
    } catch {
      return reject(503);
    }
    if (!candidate) return reject(unavailable ? 503 : 401);
    let body;
    try {
      body = JSON.parse(raw.toString("utf8"));
    } catch {
      return reject(401);
    }
    if (
      !body?.event ||
      !body?.rule ||
      !body?.delivery ||
      typeof body.event.id !== "string" ||
      typeof body.event.type !== "string" ||
      typeof body.delivery.id !== "string" ||
      !/^([1-9][0-9]{0,18})$/.test(body.delivery.id) ||
      !Number.isSafeInteger(body.delivery.attempt) ||
      body.delivery.attempt < 1
    )
      return reject(401);
    if (
      headers["x-gnopulse-event-type"] !== body.event.type ||
      headers["x-gnopulse-event-id"] !== body.event.id ||
      headers["x-gnopulse-delivery"] !== String(body.delivery.id) ||
      headers["x-gnopulse-attempt"] !== String(body.delivery.attempt)
    )
      return reject(401);
    if (body.event.type === "engine.test") {
      if (body.rule.id !== "test_" + candidate.endpointId) return reject(401);
      if (!this.getNodeParameter("includeTests", false))
        return { webhookResponse: "Test signature verified" };
    } else if (body.rule.id !== candidate.ruleId) return reject(401);
    // Deliberately at-least-once: workflow static data cannot provide cross-worker atomic dedup.
    return { workflowData: [this.helpers.returnJsonArray(body as IDataObject)] };
  }
}

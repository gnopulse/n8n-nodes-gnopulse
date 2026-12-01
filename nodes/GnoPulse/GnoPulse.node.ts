import type {
  IExecuteFunctions,
  INodeType,
  INodeTypeDescription,
  INodeExecutionData,
  IDataObject,
} from "n8n-workflow";
import { NodeConnectionTypes } from "n8n-workflow";
import { api } from "../../lib/api";
export function readPath(operation: string, resource: string) {
  const part = encodeURIComponent(resource);
  switch (operation) {
    case "blocks":
      return "/blocks";
    case "transactions":
      return "/transactions";
    case "pools":
      return "/pools";
    case "transaction":
      if (!/^(?:[A-Fa-f0-9]{64}|[A-Za-z0-9+/]{43}=)$/.test(resource))
        throw new Error("Enter a transaction hash");
      return "/transactions/" + part;
    case "walletTransfers":
      if (!/^g1[a-z0-9]{38}$/.test(resource)) throw new Error("Enter a gno address");
      return "/wallets/" + part + "/transfers";
    case "tokenHolders":
      if (
        !/^gno\.land\/[rp]\/[A-Za-z0-9_./-]+(?:\.[A-Za-z0-9_]+)?$/.test(resource) ||
        resource.includes("..")
      )
        throw new Error("Enter a token path");
      return "/tokens/" + part + "/holders";
    default:
      throw new Error("Unknown read operation");
  }
}
export class GnoPulse implements INodeType {
  description: INodeTypeDescription = {
    displayName: "GnoPulse",
    name: "gnoPulse",
    icon: "file:gnopulse.svg",
    group: ["transform"],
    version: 1,
    description: "Read indexed GnoPulse data",
    defaults: { name: "GnoPulse" },
    inputs: [NodeConnectionTypes.Main],
    outputs: [NodeConnectionTypes.Main],
    credentials: [{ name: "gnoPulseApi", required: true }],
    properties: [
      {
        displayName: "Operation",
        name: "operation",
        type: "options",
        default: "transactions",
        noDataExpression: true,
        options: [
          { name: "Get Blocks", value: "blocks", action: "Get blocks" },
          { name: "Get Transactions", value: "transactions", action: "Get transactions" },
          { name: "Get Transaction", value: "transaction", action: "Get transaction" },
          {
            name: "Get Wallet Transfers",
            value: "walletTransfers",
            action: "Get wallet transfers",
          },
          { name: "Get Token Holders", value: "tokenHolders", action: "Get token holders" },
          { name: "Get Pools", value: "pools", action: "Get pools" },
        ],
      },
      {
        displayName: "Resource",
        name: "resource",
        type: "string",
        default: "",
        description: "Address, token path or transaction hash for the selected operation",
      },
      {
        displayName: "Limit",
        name: "limit",
        type: "number",
        default: 50,
        typeOptions: { minValue: 1, maxValue: 100 },
      },
      {
        displayName: "Cursor",
        name: "cursor",
        type: "string",
        default: "",
        description: "before cursor for feed reads; empty for the first page",
      },
      {
        displayName: "Offset",
        name: "offset",
        type: "number",
        default: 0,
        typeOptions: { minValue: 0, maxValue: 100000 },
        description: "For bounded pool and holder lists only",
      },
    ],
  };
  async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
    const output: INodeExecutionData[] = [];
    for (let i = 0; i < this.getInputData().length; i++) {
      const operation = String(this.getNodeParameter("operation", i)),
        resource = String(this.getNodeParameter("resource", i, ""));
      const limit = Number(this.getNodeParameter("limit", i, 50)),
        offset = Number(this.getNodeParameter("offset", i, 0)),
        cursor = String(this.getNodeParameter("cursor", i, ""));
      if (
        !Number.isInteger(limit) ||
        limit < 1 ||
        limit > 100 ||
        !Number.isInteger(offset) ||
        offset < 0 ||
        offset > 100000 ||
        cursor.length > 4096
      )
        throw new Error("Invalid pagination");
      const ranked = ["pools", "tokenHolders"].includes(operation),
        detail = operation === "transaction";
      if (((ranked || detail) && cursor) || (!ranked && offset))
        throw new Error("This operation does not use that pagination parameter");
      const query: Record<string, string | number> = detail
        ? {}
        : ranked
          ? { limit, offset }
          : { limit, ...(cursor ? { before: cursor } : {}) };
      const result = await api(this, "GET", readPath(operation, resource), undefined, query);
      // Preserve data/meta/errors and raw decimal strings. No hidden full scan or page-as-total.
      output.push({ json: result as IDataObject, pairedItem: { item: i } });
    }
    return [output];
  }
}

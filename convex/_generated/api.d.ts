/* eslint-disable */
/**
 * Generated `api` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type * as admin from "../admin.js";
import type * as athState from "../athState.js";
import type * as credentialUseAudit from "../credentialUseAudit.js";
import type * as cronHealth from "../cronHealth.js";
import type * as cronHealthState from "../cronHealthState.js";
import type * as cronTrigger from "../cronTrigger.js";
import type * as crons from "../crons.js";
import type * as exchangeCredentials from "../exchangeCredentials.js";
import type * as executionReporting from "../executionReporting.js";
import type * as http from "../http.js";
import type * as marketSnapshots from "../marketSnapshots.js";
import type * as purchases from "../purchases.js";
import type * as scheduledJobs from "../scheduledJobs.js";
import type * as strategies from "../strategies.js";
import type * as tenantAuth from "../tenantAuth.js";
import type * as tenantQueries from "../tenantQueries.js";
import type * as users from "../users.js";
import type * as validators from "../validators.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";

declare const fullApi: ApiFromModules<{
  admin: typeof admin;
  athState: typeof athState;
  credentialUseAudit: typeof credentialUseAudit;
  cronHealth: typeof cronHealth;
  cronHealthState: typeof cronHealthState;
  cronTrigger: typeof cronTrigger;
  crons: typeof crons;
  exchangeCredentials: typeof exchangeCredentials;
  executionReporting: typeof executionReporting;
  http: typeof http;
  marketSnapshots: typeof marketSnapshots;
  purchases: typeof purchases;
  scheduledJobs: typeof scheduledJobs;
  strategies: typeof strategies;
  tenantAuth: typeof tenantAuth;
  tenantQueries: typeof tenantQueries;
  users: typeof users;
  validators: typeof validators;
}>;

/**
 * A utility for referencing Convex functions in your app's public API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = api.myModule.myFunction;
 * ```
 */
export declare const api: FilterApi<
  typeof fullApi,
  FunctionReference<any, "public">
>;

/**
 * A utility for referencing Convex functions in your app's internal API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = internal.myModule.myFunction;
 * ```
 */
export declare const internal: FilterApi<
  typeof fullApi,
  FunctionReference<any, "internal">
>;

export declare const components: {};

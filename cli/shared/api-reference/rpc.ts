import { createRPCClient } from "ttunlov:webapp/rpc";

import type API_REFERENCE_ROUTER from "./router.ts";

export const API_REFERENCE_RPC = createRPCClient<typeof API_REFERENCE_ROUTER>("/rpc");

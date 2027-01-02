/**
 * Native UI window host channel, open window registries, event routing, and bridge-backed property helpers.
 *
 * @module ttunlov:app/_window/bridge
 * @internal
 */
import type {
  InternalWindowController,
  MutableWindowState,
  UIEventRecord,
  Window,
} from "ttunlov:app/_window/types";
import { WINDOW_MUTABLE_PROP_SPECS, WindowError } from "ttunlov:app/_window/types";

declare const $ttunlov_app_window_bridge: __TtunlovHostChannelBridge;

export interface WindowHostChannel {
  call<ResultType = unknown>(operation: string, payload?: unknown): ResultType;
  callAsync<ResultType = unknown>(operation: string, payload?: unknown): Promise<ResultType>;
  callBinary(
    operation: string,
    payload?: unknown,
    inputBytes?: ArrayBufferView | ArrayBuffer,
  ): Uint8Array<ArrayBuffer>;
  callBinaryJSON<ResultType = unknown>(
    operation: string,
    payload?: unknown,
    inputBytes?: ArrayBufferView | ArrayBuffer,
  ): ResultType;
  request<ResultType = unknown>(
    operation: string,
    payload?: Readonly<Record<string, unknown>>,
  ): Promise<ResultType>;
  requestBinary<ResultType = unknown>(
    operation: string,
    payload?: Readonly<Record<string, unknown>>,
    inputBytes?: ArrayBufferView | ArrayBuffer,
  ): Promise<ResultType>;
  resolveRequest(requestId: number, value: unknown): boolean;
  rejectRequest(requestId: number, errorName: string, message: string, errorCode?: string): boolean;
  setCallback<PayloadType = unknown, ResultType = unknown>(
    handler: (payload: PayloadType) => ResultType,
  ): void;
  onEvents<EventType = Record<string, unknown>>(handler?: (event: EventType) => void): void;
  reconstructError(errorName: string, message: string, errorCode?: string): Error;
}

export const windowChannel: WindowHostChannel = $ttunlov_create_host_channel(
  $ttunlov_app_window_bridge,
  {
    defaultErrorName: "WindowError",
    errorConstructors: { WindowError },
    drainOperation: "drain_events",
  },
);

export const openWindows: Map<string, Window> = new Map<string, Window>();
export const windowControllers: Map<string, InternalWindowController> = new Map<
  string,
  InternalWindowController
>();

function dispatchWindowLifecycleEvent(
  controller: InternalWindowController,
  eventRecord: UIEventRecord,
): boolean {
  const eventType = eventRecord.type;
  if (
    eventType === "resized" &&
    eventRecord.width !== undefined &&
    eventRecord.height !== undefined
  ) {
    controller.handleResize(eventRecord.width, eventRecord.height);
    return true;
  }
  if (eventType === "moved" && eventRecord.x !== undefined && eventRecord.y !== undefined) {
    controller.handleMove(eventRecord.x, eventRecord.y);
    return true;
  }
  if (eventType === "focused" && eventRecord.focused !== undefined) {
    controller.handleFocus(eventRecord.focused);
    return true;
  }
  if (eventType === "scale_factor_changed" && eventRecord.scaleFactor !== undefined) {
    controller.handleScaleFactorChange(eventRecord.scaleFactor);
    return true;
  }
  if (eventType === "close_requested") {
    void controller.handleCloseRequested();
    return true;
  }
  if (eventType === "closed") {
    controller.handleClosed();
    return true;
  }
  return false;
}

function dispatchWindowContentEvent(
  controller: InternalWindowController,
  eventRecord: UIEventRecord,
): void {
  const eventType = eventRecord.type;
  if (
    eventType === "media_query_change" &&
    eventRecord.queryId !== undefined &&
    eventRecord.matches !== undefined
  ) {
    controller.handleMediaChange(eventRecord.queryId, eventRecord.matches);
  } else if (eventType === "dom_event" && eventRecord.eventType !== undefined) {
    controller.handleDOMEvent(
      eventRecord.eventType,
      eventRecord.nodeId,
      eventRecord.bubbles,
      eventRecord.cancelable,
      eventRecord.detail,
    );
  }
}

windowChannel.onEvents<UIEventRecord>((eventRecord) => {
  if (eventRecord.windowId === undefined) return;
  const controller = windowControllers.get(eventRecord.windowId);
  if (controller === undefined) return;
  if (!dispatchWindowLifecycleEvent(controller, eventRecord)) {
    dispatchWindowContentEvent(controller, eventRecord);
  }
});

function defineWindowFlagProp(
  target: object,
  windowId: string,
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- binds property setters mutating MutableWindowState in place
  state: MutableWindowState,
  propertyName: keyof MutableWindowState,
  operation: string,
  payloadKey: string,
): void {
  Object.defineProperty(target, propertyName, {
    get(): unknown {
      return state[propertyName];
    },
    set(nextValue: unknown): void {
      Reflect.set(state, propertyName, nextValue);
      windowChannel.call(operation, { windowId, [payloadKey]: nextValue });
    },
    enumerable: true,
    configurable: true,
  });
}

export function defineWindowFlagProps(
  target: object,
  windowId: string,
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- binds property setters mutating MutableWindowState in place
  state: MutableWindowState,
): void {
  for (const [propertyName, operation, payloadKey] of WINDOW_MUTABLE_PROP_SPECS) {
    defineWindowFlagProp(target, windowId, state, propertyName, operation, payloadKey);
  }
}

function defineNodeAttributeProp(
  target: object,
  windowId: string,
  nodeId: number,
  propertyName: string,
  attributeName: string,
): void {
  Object.defineProperty(target, propertyName, {
    get(): string {
      const res = windowChannel.call<{ readonly value: string | null }>("get_attribute", {
        windowId,
        nodeId,
        name: attributeName,
      });
      return res.value ?? "";
    },
    set(value: string): void {
      windowChannel.call("set_attribute", {
        windowId,
        nodeId,
        name: attributeName,
        value,
      });
    },
    enumerable: true,
    configurable: true,
  });
}

export function defineNodeAttributeProps(
  target: object,
  windowId: string,
  nodeId: number,
  mappings: readonly (readonly [string, string])[],
): void {
  for (const [propertyName, attributeName] of mappings) {
    defineNodeAttributeProp(target, windowId, nodeId, propertyName, attributeName);
  }
}

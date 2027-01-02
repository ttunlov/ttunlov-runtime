/* oxlint-disable max-lines */
/**
 * Installs `navigator` OS integrations (`hardwareConcurrency`, `onLine`,
 * `language`, `languages`, `clipboard`, `wakeLock`, `getBattery`,
 * `permissions`, `canShare`, `share`, `setAppBadge`, `clearAppBadge`) and the
 * global `Notification` class backed by `__native.web_navigator_call`.
 *
 * @module ttunlov:web/navigator
 * @internal
 */
/** Native host bridge contract for `navigator` OS integration RPC calls. */
export interface WebNavigatorNativeBridge {
  __ttunlov_web_navigator_wake?: () => void;
  web_navigator_call(operation: string, payloadJSON: string): string;
}

interface NavigatorSnapshotResponse {
  readonly hardwareConcurrency: number;
  readonly language: string;
  readonly languages: readonly string[];
  readonly onLine: boolean;
}

interface BatteryResponse {
  readonly charging: boolean;
  readonly chargingTime: number | null;
  readonly dischargingTime: number | null;
  readonly level: number;
}

interface WakeLockResponse {
  readonly id: number;
  readonly type: WakeLockType;
}

interface NotificationShowResponse {
  readonly id: number;
}

interface NavigatorEventRecord {
  readonly event?: string;
  readonly id?: number;
  readonly language?: string;
  readonly languages?: readonly string[];
  readonly type: string;
}

interface NavigatorGlobalTarget {
  dispatchEvent?: (event: Event) => boolean;
  navigator?: Record<string, unknown>;
  Notification?: unknown;
  structuredClone?: <T>(value: T) => T;
}

interface NotificationDispatchTarget {
  handleHostEvent(eventName: string): void;
}

interface NavigatorRuntimeState {
  readonly activeNotifications: Map<number, NotificationDispatchTarget>;
  readonly activeWakeLocks: Map<number, () => void>;
  currentLanguage: string;
  currentLanguages: readonly string[];
  currentOnline: boolean;
  readonly globalTarget: NavigatorGlobalTarget;
  readonly navigatorHostChannel: __TtunlovHostChannel;
}

// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- reads structuredClone from mutable global target
function cloneNotificationData(globalTarget: NavigatorGlobalTarget, rawData: unknown): unknown {
  if (rawData === undefined) {
    return null;
  }
  if (typeof globalTarget.structuredClone === "function") {
    try {
      return globalTarget.structuredClone(rawData);
    } catch {
      return rawData;
    }
  }
  return rawData;
}

function hasValidShareData(data?: ShareData): boolean {
  if (data === undefined || data === null) {
    return false;
  }
  const hasTitle = typeof data.title === "string" && data.title.length > 0;
  const hasText = typeof data.text === "string" && data.text.length > 0;
  const hasUrl = typeof data.url === "string" && data.url.length > 0;
  const hasFiles = Array.isArray(data.files) && data.files.length > 0;
  return hasTitle || hasText || hasUrl || hasFiles;
}

function resolvedVoid(): Promise<void> {
  return Promise.resolve();
}

function dispatchGlobalNavigatorEvent(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- dispatches events on globalTarget
  globalTarget: NavigatorGlobalTarget,
  eventName: string,
): void {
  if (typeof globalTarget.dispatchEvent === "function") {
    globalTarget.dispatchEvent(new Event(eventName));
  }
}

function handleNavigatorEventRecord(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- mutates navigator runtime state in place
  state: NavigatorRuntimeState,
  record: NavigatorEventRecord,
): void {
  if (record.type === "online") {
    state.currentOnline = true;
    dispatchGlobalNavigatorEvent(state.globalTarget, "online");
  } else if (record.type === "offline") {
    state.currentOnline = false;
    dispatchGlobalNavigatorEvent(state.globalTarget, "offline");
  } else if (record.type === "languagechange") {
    if (record.language !== undefined) {
      state.currentLanguage = record.language;
    }
    if (record.languages !== undefined) {
      state.currentLanguages = Object.freeze(record.languages.slice());
    }
    dispatchGlobalNavigatorEvent(state.globalTarget, "languagechange");
  } else if (record.type === "wakelockrelease" && record.id !== undefined) {
    const releaseCallback = state.activeWakeLocks.get(record.id);
    if (releaseCallback !== undefined) {
      state.activeWakeLocks.delete(record.id);
      releaseCallback();
    }
  } else if (
    record.type === "notification" &&
    record.id !== undefined &&
    record.event !== undefined
  ) {
    const notificationTarget = state.activeNotifications.get(record.id);
    if (notificationTarget !== undefined) {
      notificationTarget.handleHostEvent(record.event);
    }
  }
}

class TtunlovPermissionStatus extends EventTarget implements PermissionStatus {
  readonly name: string;
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- Web IDL PermissionStatus handler signature
  onchange: ((this: PermissionStatus, ev: Event) => unknown) | null = null;
  readonly state: PermissionState = "granted";

  constructor(name: string) {
    super();
    this.name = name;
  }
}

class TtunlovBatteryManager extends EventTarget implements BatteryManager {
  readonly charging: boolean;
  readonly chargingTime: number;
  readonly dischargingTime: number;
  readonly level: number;
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- Web IDL BatteryManager handler signature
  onchargingchange: ((this: BatteryManager, ev: Event) => unknown) | null = null;
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- Web IDL BatteryManager handler signature
  onchargingtimechange: ((this: BatteryManager, ev: Event) => unknown) | null = null;
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- Web IDL BatteryManager handler signature
  ondischargingtimechange: ((this: BatteryManager, ev: Event) => unknown) | null = null;
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- Web IDL BatteryManager handler signature
  onlevelchange: ((this: BatteryManager, ev: Event) => unknown) | null = null;

  constructor(snapshot: BatteryResponse) {
    super();
    this.charging = snapshot.charging;
    this.chargingTime = snapshot.chargingTime ?? Infinity;
    this.dischargingTime = snapshot.dischargingTime ?? Infinity;
    this.level = snapshot.level;
  }
}

class TtunlovClipboard extends EventTarget implements Clipboard {
  readonly #navigatorHostChannel: __TtunlovHostChannel;

  constructor(navigatorHostChannel: Readonly<__TtunlovHostChannel>) {
    super();
    this.#navigatorHostChannel = navigatorHostChannel;
  }

  readText(): Promise<string> {
    return this.#navigatorHostChannel
      .callAsync<{ readonly text: string }>("clipboard_read_text", {})
      .then((response) => response.text);
  }

  async writeText(data: string): Promise<void> {
    await this.#navigatorHostChannel.callAsync("clipboard_write_text", {
      text: data,
    });
  }
}

class TtunlovWakeLockSentinel extends EventTarget implements WakeLockSentinel {
  #isReleased = false;
  readonly #lockId: number;
  readonly #state: NavigatorRuntimeState;
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- Web IDL WakeLockSentinel handler signature
  onrelease: ((this: WakeLockSentinel, ev: Event) => unknown) | null = null;
  readonly type: WakeLockType;

  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- registers wake lock callback in state
  constructor(state: NavigatorRuntimeState, lockId: number, type: WakeLockType) {
    super();
    this.#state = state;
    this.#lockId = lockId;
    this.type = type;
    state.activeWakeLocks.set(lockId, () => {
      this.#markReleased();
    });
  }

  #markReleased(): void {
    if (this.#isReleased) {
      return;
    }
    this.#isReleased = true;
    this.#state.activeWakeLocks.delete(this.#lockId);
    $ttunlov_dispatch_event(this, new Event("release"));
  }

  release(): Promise<void> {
    return $ttunlov_run_async(() => {
      if (this.#isReleased) {
        return;
      }
      this.#state.navigatorHostChannel.call("wake_lock_release", { id: this.#lockId });
      this.#markReleased();
    });
  }

  get released(): boolean {
    return this.#isReleased;
  }
}

let activeNavigatorState: NavigatorRuntimeState | null = null;

function requireNavigatorState(): NavigatorRuntimeState {
  if (activeNavigatorState === null) {
    throw new DOMException("Navigator runtime is not initialized", "InvalidStateError");
  }
  return activeNavigatorState;
}

class TtunlovNotification extends EventTarget {
  static readonly permission: NotificationPermission = "granted";

  #isClosed = false;
  readonly #notificationId: number;
  readonly #state: NavigatorRuntimeState;
  readonly body: string;
  readonly data: unknown;
  readonly dir: NotificationDirection;
  readonly icon: string;
  readonly lang: string;
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- Web IDL Notification handler signature
  onclick: ((this: TtunlovNotification, ev: Event) => unknown) | null = null;
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- Web IDL Notification handler signature
  onclose: ((this: TtunlovNotification, ev: Event) => unknown) | null = null;
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- Web IDL Notification handler signature
  onerror: ((this: TtunlovNotification, ev: Event) => unknown) | null = null;
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- Web IDL Notification handler signature
  onshow: ((this: TtunlovNotification, ev: Event) => unknown) | null = null;
  readonly requireInteraction: boolean;
  readonly silent: boolean | null;
  readonly tag: string;
  readonly title: string;

  constructor(title: string, options?: NotificationOptions) {
    super();
    if (arguments.length === 0) {
      throw new TypeError("Notification constructor requires a title argument");
    }
    const state = requireNavigatorState();
    this.#state = state;
    this.title = title;
    this.body = options !== undefined && options.body !== undefined ? options.body : "";
    this.data =
      options === undefined ? null : cloneNotificationData(state.globalTarget, options.data);
    this.dir = options !== undefined && options.dir !== undefined ? options.dir : "auto";
    this.icon = options !== undefined && options.icon !== undefined ? options.icon : "";
    this.lang = options !== undefined && options.lang !== undefined ? options.lang : "";
    this.requireInteraction =
      options !== undefined && options.requireInteraction !== undefined
        ? options.requireInteraction
        : false;
    this.silent = options !== undefined && options.silent !== undefined ? options.silent : null;
    this.tag = options !== undefined && options.tag !== undefined ? options.tag : "";

    const response = state.navigatorHostChannel.call<NotificationShowResponse>(
      "notification_show",
      {
        title: this.title,
        body: this.body,
        icon: this.icon,
        tag: this.tag,
        lang: this.lang,
        dir: this.dir,
        requireInteraction: this.requireInteraction,
        silent: this.silent,
      },
    );
    this.#notificationId = response.id;
    state.activeNotifications.set(this.#notificationId, {
      handleHostEvent: (eventName: string): void => {
        this.#dispatchHostEvent(eventName);
      },
    });
  }

  #dispatchHostEvent(eventName: string): void {
    if (eventName === "close") {
      this.#isClosed = true;
      this.#state.activeNotifications.delete(this.#notificationId);
    }
    $ttunlov_dispatch_event(this, new Event(eventName));
  }

  close(): void {
    if (this.#isClosed) {
      return;
    }
    this.#isClosed = true;
    this.#state.activeNotifications.delete(this.#notificationId);
    this.#state.navigatorHostChannel.call("notification_close", {
      id: this.#notificationId,
    });
    $ttunlov_dispatch_event(this, new Event("close"));
  }

  static requestPermission(
    deprecatedCallback?: NotificationPermissionCallback,
  ): Promise<NotificationPermission> {
    const granted: NotificationPermission = "granted";
    if (typeof deprecatedCallback === "function") {
      deprecatedCallback(granted);
    }
    return Promise.resolve(granted);
  }
}

// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- holds mutable navigator runtime state
function createWakeLockApi(state: NavigatorRuntimeState): WakeLock {
  return {
    request(type?: WakeLockType): Promise<WakeLockSentinel> {
      return $ttunlov_run_async(() => {
        const requestedType: WakeLockType = type ?? "screen";
        if (requestedType !== "screen") {
          throw new DOMException("Unsupported wake lock type", "NotSupportedError");
        }
        const response = state.navigatorHostChannel.call<WakeLockResponse>("wake_lock_request", {
          type: requestedType,
        });
        return new TtunlovWakeLockSentinel(state, response.id, response.type);
      });
    },
  };
}

function defineNavigatorProperties(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- defines properties on navigatorObject in place
  navigatorObject: Record<string, unknown>,
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- holds mutable navigator runtime state
  state: NavigatorRuntimeState,
  hardwareConcurrency: number,
): void {
  const permissions: Permissions = {
    query(permissionDesc: { readonly name: string }): Promise<PermissionStatus> {
      return $ttunlov_run_async(() => new TtunlovPermissionStatus(permissionDesc.name));
    },
  };

  Object.defineProperties(navigatorObject, {
    hardwareConcurrency: { value: hardwareConcurrency, enumerable: true, configurable: true },
    onLine: { get: (): boolean => state.currentOnline, enumerable: true, configurable: true },
    language: { get: (): string => state.currentLanguage, enumerable: true, configurable: true },
    languages: {
      get: (): readonly string[] => state.currentLanguages,
      enumerable: true,
      configurable: true,
    },
    clipboard: {
      value: new TtunlovClipboard(state.navigatorHostChannel),
      enumerable: true,
      configurable: true,
    },
    wakeLock: { value: createWakeLockApi(state), enumerable: true, configurable: true },
    permissions: { value: permissions, enumerable: true, configurable: true },
    getBattery: {
      value: (): Promise<BatteryManager> =>
        state.navigatorHostChannel
          .callAsync<BatteryResponse>("get_battery", {})
          .then((response) => new TtunlovBatteryManager(response)),
      enumerable: true,
      configurable: true,
    },
    canShare: { value: hasValidShareData, enumerable: true, configurable: true },
    // Desktop Linux does not expose a standardized system share sheet or app badge API.
    share: { value: resolvedVoid, enumerable: true, configurable: true },
    setAppBadge: { value: resolvedVoid, enumerable: true, configurable: true },
    clearAppBadge: { value: resolvedVoid, enumerable: true, configurable: true },
  });
}

/**
 * Installs `navigator` OS integration properties and `Notification` onto `globalThis`.
 *
 * @param __native Native host bridge implementing `web_navigator_call`
 */
export function installWebNavigator(__native: Readonly<WebNavigatorNativeBridge>): void {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- installs navigator and Notification onto globalThis
  const globalTarget = globalThis as unknown as NavigatorGlobalTarget;

  const navigatorHostChannel = $ttunlov_bind_host_channel(__native, "web_navigator", {
    defaultErrorName: "OperationError",
  });

  const initialSnapshot = navigatorHostChannel.call<NavigatorSnapshotResponse>("snapshot", {});
  const state: NavigatorRuntimeState = {
    globalTarget,
    navigatorHostChannel,
    activeWakeLocks: new Map<number, () => void>(),
    activeNotifications: new Map<number, NotificationDispatchTarget>(),
    currentOnline: initialSnapshot.onLine,
    currentLanguage: initialSnapshot.language,
    currentLanguages: Object.freeze(initialSnapshot.languages.slice()),
  };
  activeNavigatorState = state;

  Reflect.set(__native, "__ttunlov_web_navigator_wake", function drainNavigatorEvents(): void {
    const events = navigatorHostChannel.call<readonly NavigatorEventRecord[]>("drain_events", {});
    for (let index = 0; index < events.length; index += 1) {
      const record = events[index];
      if (record !== undefined) {
        handleNavigatorEventRecord(state, record);
      }
    }
  });

  globalTarget.navigator ??= {};
  defineNavigatorProperties(globalTarget.navigator, state, initialSnapshot.hardwareConcurrency);

  Object.defineProperty(globalTarget, "Notification", {
    value: TtunlovNotification,
    enumerable: false,
    configurable: true,
    writable: true,
  });
}

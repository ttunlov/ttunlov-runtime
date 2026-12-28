/* oxlint-disable max-lines, max-classes-per-file */
/**
 * Installs `navigator` OS integrations (`hardwareConcurrency`, `onLine`,
 * `language`, `languages`, `clipboard`, `wakeLock`, `getBattery`,
 * `permissions`, `canShare`, `share`, `setAppBadge`, `clearAppBadge`) and the
 * global `Notification` class backed by `__native.web_navigator_call`.
 *
 * @module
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
  globalTarget: NavigatorGlobalTarget,
  eventName: string,
): void {
  if (typeof globalTarget.dispatchEvent === "function") {
    globalTarget.dispatchEvent(new Event(eventName));
  }
}

function handleNavigatorEventRecord(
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
  onchargingchange: ((this: BatteryManager, ev: Event) => unknown) | null = null;
  onchargingtimechange: ((this: BatteryManager, ev: Event) => unknown) | null = null;
  ondischargingtimechange: ((this: BatteryManager, ev: Event) => unknown) | null = null;
  onlevelchange: ((this: BatteryManager, ev: Event) => unknown) | null = null;

  constructor(snapshot: BatteryResponse) {
    super();
    this.charging = snapshot.charging;
    this.chargingTime = snapshot.chargingTime === null ? Infinity : snapshot.chargingTime;
    this.dischargingTime = snapshot.dischargingTime === null ? Infinity : snapshot.dischargingTime;
    this.level = snapshot.level;
  }
}

class TtunlovClipboard extends EventTarget implements Clipboard {
  readonly #navigatorHostChannel: __TtunlovHostChannel;

  constructor(navigatorHostChannel: __TtunlovHostChannel) {
    super();
    this.#navigatorHostChannel = navigatorHostChannel;
  }

  readText(): Promise<string> {
    return this.#navigatorHostChannel
      .callAsync<{ readonly text: string }>("clipboard_read_text", {})
      .then((response) => response.text);
  }

  writeText(data: string): Promise<void> {
    return this.#navigatorHostChannel
      .callAsync<unknown>("clipboard_write_text", { text: String(data) })
      .then((): void => {});
  }
}

class TtunlovWakeLockSentinel extends EventTarget implements WakeLockSentinel {
  #isReleased = false;
  readonly #lockId: number;
  readonly #state: NavigatorRuntimeState;
  onrelease: ((this: WakeLockSentinel, ev: Event) => unknown) | null = null;
  readonly type: WakeLockType;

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
    __ttunlov_dispatch_event(this, new Event("release"));
  }

  release(): Promise<void> {
    return __ttunlov_run_async(() => {
      if (this.#isReleased) {
        return;
      }
      this.#state.navigatorHostChannel.call<unknown>("wake_lock_release", { id: this.#lockId });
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
  onclick: ((this: TtunlovNotification, ev: Event) => unknown) | null = null;
  onclose: ((this: TtunlovNotification, ev: Event) => unknown) | null = null;
  onerror: ((this: TtunlovNotification, ev: Event) => unknown) | null = null;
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
    this.title = String(title);
    this.body = options !== undefined && options.body !== undefined ? String(options.body) : "";
    this.data =
      options === undefined ? null : cloneNotificationData(state.globalTarget, options.data);
    this.dir = options !== undefined && options.dir !== undefined ? options.dir : "auto";
    this.icon = options !== undefined && options.icon !== undefined ? String(options.icon) : "";
    this.lang = options !== undefined && options.lang !== undefined ? String(options.lang) : "";
    this.requireInteraction =
      options !== undefined && options.requireInteraction !== undefined
        ? Boolean(options.requireInteraction)
        : false;
    this.silent = options !== undefined && options.silent !== undefined ? options.silent : null;
    this.tag = options !== undefined && options.tag !== undefined ? String(options.tag) : "";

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
    __ttunlov_dispatch_event(this, new Event(eventName));
  }

  close(): void {
    if (this.#isClosed) {
      return;
    }
    this.#isClosed = true;
    this.#state.activeNotifications.delete(this.#notificationId);
    this.#state.navigatorHostChannel.call<unknown>("notification_close", {
      id: this.#notificationId,
    });
    __ttunlov_dispatch_event(this, new Event("close"));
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

function createWakeLockApi(state: NavigatorRuntimeState): WakeLock {
  return {
    request(type?: WakeLockType): Promise<WakeLockSentinel> {
      return __ttunlov_run_async(() => {
        const requestedType: WakeLockType = type === undefined ? "screen" : type;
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
  navigatorObject: Record<string, unknown>,
  state: NavigatorRuntimeState,
  hardwareConcurrency: number,
): void {
  const permissions: Permissions = {
    query(permissionDesc: { readonly name: string }): Promise<PermissionStatus> {
      return __ttunlov_run_async(() => new TtunlovPermissionStatus(String(permissionDesc.name)));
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
export function installWebNavigator(__native: WebNavigatorNativeBridge): void {
  const globalTarget = globalThis as unknown as NavigatorGlobalTarget;

  const navigatorHostChannel = __ttunlov_bind_host_channel(
    __native as unknown as Readonly<Record<string, unknown>>,
    "web_navigator",
    { defaultErrorName: "OperationError" },
  );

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

  // oxlint-disable-next-line no-underscore-dangle
  __native.__ttunlov_web_navigator_wake = function drainNavigatorEvents(): void {
    const events = navigatorHostChannel.call<readonly NavigatorEventRecord[]>("drain_events", {});
    for (let index = 0; index < events.length; index += 1) {
      const record = events[index];
      if (record !== undefined) {
        handleNavigatorEventRecord(state, record);
      }
    }
  };

  if (globalTarget.navigator === undefined) {
    globalTarget.navigator = {};
  }
  defineNavigatorProperties(globalTarget.navigator, state, initialSnapshot.hardwareConcurrency);

  Object.defineProperty(globalTarget, "Notification", {
    value: TtunlovNotification,
    enumerable: false,
    configurable: true,
    writable: true,
  });
}

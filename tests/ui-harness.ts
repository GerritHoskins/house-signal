import { readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import vm from 'node:vm';
import { transformSync } from 'esbuild';

/**
 * Executes the real UI components and event callbacks with deterministic hook
 * state and native host doubles. This is not a React Native renderer: layout,
 * screen-reader behavior, OS focus, animation timing and concurrent React are
 * deliberately outside its evidence. Hidden children remain mounted, so tests
 * can detect state loss caused by conditional component removal.
 */
type Props = Record<string, any>;
type Element = { type: any; props: Props; key?: string | number };
type Hook = { value?: any; deps?: unknown[]; cleanup?: () => void };
type Instance = { type: any; hooks: Hook[]; cursor: number; props?: Props; result?: any; changed?: boolean };
export interface UiNode { type: string; props: Props; hidden: boolean; path: string; value?: string; text: string }

export class UiHarness {
  private current: Instance | null = null;
  private instances = new Map<string, Instance>();
  private hosts = new Map<string, any>();
  private visited = new Set<string>();
  private modules = new Map<string, { exports: any }>();
  private effects: (() => void)[] = [];
  private frames = new Map<number, () => void>();
  private frameId = 0;
  private dirty = false;
  private root: Element | null = null;
  private fragment = Symbol('Fragment');
  private componentIds = new WeakMap<object, number>();
  private nextComponentId = 0;
  private renders = new Map<string, number>();
  nodes: UiNode[] = [];
  keyboardDismissals = 0;
  focusedField: string | null = null;
  scrollCalls: Props[] = [];
  announcements: string[] = [];
  /** Set to make the system share sheet fail to open. */
  shareFails = false;
  /** Texts copied through expo-clipboard, in order. */
  clipboard: string[] = [];
  clipboardFails = false;
  /** Screen size in points and the system text scale. */
  window = { width: 390, height: 844, fontScale: 1, scale: 1 };
  /** Paths of the host nodes given screen-reader focus, in order. */
  accessibilityFocus: string[] = [];
  private backListeners: (() => boolean | null | undefined)[] = [];
  private mocks = new Map<string, any>();
  /**
   * Replaces a module for everything loaded afterwards. `id` is a package name, or a project
   * file without its extension, such as `src/auth/client`.
   */
  mock(id: string, exports: any) { this.mocks.set(id, exports); }

  private hook(): Hook {
    if (!this.current) throw new Error('A hook ran outside a component.');
    return this.current.hooks[this.current.cursor++] ??= {};
  }
  private sameDeps(a?: unknown[], b?: unknown[]) { return !!a && !!b && a.length === b.length && a.every((value, index) => Object.is(value, b[index])); }
  private react = {
    createElement: (type: any, props: Props | null, ...children: any[]): Element => ({ type, key: props?.key, props: { ...props, ...(children.length ? { children: children.length === 1 ? children[0] : children } : {}) } }),
    Fragment: this.fragment,
    /** Like React.memo: an instance whose props compare equal keeps its last output. */
    memo: (component: any, equal?: (previous: Props, next: Props) => boolean) => Object.assign((props: Props) => component(props), {
      memoOf: component,
      equal: equal ?? ((a: Props, b: Props) => Object.keys(a).length === Object.keys(b).length && Object.keys(a).every(key => Object.is(a[key], b[key]))),
    }),
    useState: (initial: any) => {
      const hook = this.hook(), owner = this.current!;
      if (!('value' in hook)) hook.value = typeof initial === 'function' ? initial() : initial;
      return [hook.value, (next: any) => { const value = typeof next === 'function' ? next(hook.value) : next; if (!Object.is(value, hook.value)) { hook.value = value; owner.changed = true; this.dirty = true; } }];
    },
    useRef: (initial: any) => { const hook = this.hook(); return hook.value ??= { current: initial }; },
    useEffect: (effect: () => void | (() => void), deps?: unknown[]) => {
      const hook = this.hook();
      if (!this.sameDeps(hook.deps, deps)) {
        hook.deps = deps;
        this.effects.push(() => { hook.cleanup?.(); const cleanup = effect(); hook.cleanup = typeof cleanup === 'function' ? cleanup : undefined; });
      }
    },
    useMemo: (factory: () => any, deps: unknown[]) => { const hook = this.hook(); if (!this.sameDeps(hook.deps, deps)) { hook.value = factory(); hook.deps = deps; } return hook.value; },
    useCallback: (callback: any, deps: unknown[]) => this.react.useMemo(() => callback, deps),
    useReducer: (reducer: (state: any, action: any) => any, initial: any, init?: (value: any) => any) => {
      const hook = this.hook(), owner = this.current!;
      if (!('value' in hook)) hook.value = init ? init(initial) : initial;
      return [hook.value, (action: any) => { const next = reducer(hook.value, action); if (!Object.is(next, hook.value)) { hook.value = next; owner.changed = true; this.dirty = true; } }];
    },
  };
  private native = {
    View: 'View', Text: 'Text', Pressable: 'Pressable', TextInput: 'TextInput', ScrollView: 'ScrollView', Modal: 'Modal', Image: 'Image',
    KeyboardAvoidingView: 'KeyboardAvoidingView', ActivityIndicator: 'ActivityIndicator', RefreshControl: 'RefreshControl',
    Platform: { OS: 'android', select: (values: Props) => values.android ?? values.default },
    StyleSheet: { create: (styles: Props) => styles },
    Keyboard: { dismiss: () => { this.keyboardDismissals++; } },
    BackHandler: { addEventListener: (_event: string, listener: () => boolean | null | undefined) => {
      this.backListeners.push(listener);
      return { remove: () => { const index = this.backListeners.indexOf(listener); if (index >= 0) this.backListeners.splice(index, 1); } };
    } },
    AppState: { currentState: 'active', addEventListener: () => ({ remove() {} }) },
    Share: { share: async () => { if (this.shareFails) throw new Error('No share sheet.'); return { action: 'sharedAction' }; } },
    AccessibilityInfo: {
      announceForAccessibility: (message: string) => { this.announcements.push(message); },
      announceForAccessibilityWithOptions: (message: string) => { this.announcements.push(message); },
      setAccessibilityFocus: (handle: any) => { this.accessibilityFocus.push(handle.path); }, isReduceMotionEnabled: async () => true,
      addEventListener: () => ({ remove() {} }),
    },
    findNodeHandle: (node: any) => node ?? null,
    useWindowDimensions: () => this.window,
    Animated: {
      View: 'Animated.View', Value: class { constructor(public value: number) {} setValue(value: number) { this.value = value; } stopAnimation() {} },
      parallel: () => ({ start() {}, stop() {} }), timing: () => ({ start() {}, stop() {} }),
    },
    Easing: { cubic: (value: number) => value, out: (fn: any) => fn },
  };

  load(relative: string): any {
    const filename = path.resolve(process.cwd(), relative);
    return this.loadFile(filename);
  }
  private loadFile(filename: string): any {
    if (/\.png$/.test(filename)) return filename;
    if (!path.extname(filename)) filename = ['.ts', '.tsx', '.js'].map(extension => filename + extension).find(existsSync) ?? filename;
    const prior = this.modules.get(filename);
    if (prior) return prior.exports;
    const module = { exports: {} as any };
    this.modules.set(filename, module);
    const code = transformSync(readFileSync(filename, 'utf8'), { loader: filename.endsWith('.tsx') ? 'tsx' : 'ts', format: 'cjs', jsx: 'transform', target: 'node22' }).code;
    const localRequire = (id: string): any => {
      const mockKey = id.startsWith('.') ? path.relative(process.cwd(), path.resolve(path.dirname(filename), id)).split(path.sep).join('/') : id;
      if (this.mocks.has(mockKey)) return this.mocks.get(mockKey);
      if (id === 'react') return this.react;
      if (id === 'react-native') return this.native;
      if (id === 'react-native-safe-area-context') return { SafeAreaView: 'SafeAreaView' };
      if (id === 'expo-clipboard') return { setStringAsync: async (text: string) => { if (this.clipboardFails) throw new Error('No clipboard.'); this.clipboard.push(text); return true; } };
      if (id === 'expo-crypto') return { randomUUID: () => `fixture-card-${++this.nextComponentId}` };
      if (id.startsWith('.')) return this.loadFile(path.resolve(path.dirname(filename), id));
      return createRequire(filename)(id);
    };
    const wrapper = vm.runInNewContext(`(function(require,module,exports){${code}\n})`, {
      console, Error, Date, Promise, Map, Set, setTimeout, clearTimeout, AbortController, Response,
      requestAnimationFrame: (callback: () => void) => { const id = ++this.frameId; this.frames.set(id, callback); return id; },
      cancelAnimationFrame: (id: number) => this.frames.delete(id), setInterval: () => 1, clearInterval() {},
    }, { filename });
    wrapper(localRequire, module, module.exports);
    return module.exports;
  }
  /** How many times a component function has run, by its name. */
  renderCount(name: string) { return this.renders.get(name) ?? 0; }
  mount(component: any, props: Props) { this.root = this.react.createElement(component, props); this.render(); }
  update(props: Props) { if (!this.root) throw new Error('Nothing is mounted.'); this.root = { ...this.root, props }; this.render(); }
  private textOf(value: any): string {
    if (value === null || value === undefined || typeof value === 'boolean') return '';
    if (typeof value === 'string' || typeof value === 'number') return String(value);
    if (Array.isArray(value)) return value.map(child => this.textOf(child)).join('');
    return this.textOf(value.props?.children);
  }
  private flattenStyle(style: any): Props { return Array.isArray(style) ? Object.assign({}, ...style.map(item => this.flattenStyle(item))) : typeof style === 'function' ? this.flattenStyle(style({ pressed: false })) : style || {}; }
  private visit(value: any, location: string, hidden = false): void {
    if (value === null || value === undefined || typeof value === 'boolean' || typeof value === 'string' || typeof value === 'number') return;
    if (Array.isArray(value)) { value.forEach((child, index) => this.visit(child, `${location}/${child?.key ?? index}`, hidden)); return; }
    const element = value as Element;
    const keyedLocation = element.key !== undefined ? `${location}:key=${element.key}` : location;
    if (element.type === this.fragment) { this.visit(element.props.children, `${keyedLocation}/fragment`, hidden); return; }
    if (typeof element.type === 'function') {
      let id = this.componentIds.get(element.type); if (!id) { id = ++this.nextComponentId; this.componentIds.set(element.type, id); }
      const key = `${keyedLocation}/component${id}`;
      const instance = this.instances.get(key) ?? { type: element.type, hooks: [], cursor: 0 };
      this.instances.set(key, instance); this.visited.add(key); instance.cursor = 0;
      if (element.type.memoOf && instance.props && !instance.changed && element.type.equal(instance.props, element.props)) {
        this.visit(instance.result, key, hidden); return;
      }
      const name = (element.type.memoOf ?? element.type).name;
      this.renders.set(name, (this.renders.get(name) ?? 0) + 1);
      const previous = this.current; this.current = instance;
      const result = element.type(element.props); this.current = previous;
      instance.props = element.props; instance.result = result; instance.changed = false;
      this.visit(result, key, hidden); return;
    }
    const style = this.flattenStyle(element.props.style);
    const isHidden = hidden || style.display === 'none' || element.props.accessibilityElementsHidden === true || (element.type === 'Modal' && !element.props.visible);
    const host = this.hosts.get(keyedLocation) ?? {
      path: keyedLocation,
      value: element.props.defaultValue ?? '',
      focus: () => { this.focusedField = element.props.accessibilityLabel ?? keyedLocation; },
      scrollTo: (options: Props) => this.scrollCalls.push(options), scrollToEnd: (options: Props) => this.scrollCalls.push({ ...options, end: true }),
      getInnerViewNode: () => 1, getInnerViewRef: () => ({ nativeView: true }),
      measureLayout: (parent: any, callback: (...values: number[]) => void) => {
        // RN 0.88's native element API silently rejects numeric node handles.
        if (parent?.nativeView) callback(0, 420, 100, 40);
      },
    };
    this.hosts.set(keyedLocation, host); this.visited.add(`host:${keyedLocation}`);
    if ('value' in element.props) host.value = element.props.value;
    const ref = element.props.ref;
    if (typeof ref === 'function') ref(host); else if (ref) ref.current = host;
    this.nodes.push({ type: element.type, props: element.props, hidden: isHidden, path: keyedLocation, value: host.value, text: this.textOf(element.props.children) });
    this.visit(element.props.children, `${keyedLocation}/children`, isHidden);
  }
  render() {
    let passes = 0;
    do {
      if (++passes > 30) throw new Error('UI harness detected a render loop.');
      this.dirty = false; this.visited.clear(); this.nodes = [];
      this.visit(this.root, 'root');
      for (const [key, instance] of this.instances) if (!this.visited.has(key)) { instance.hooks.forEach(hook => hook.cleanup?.()); this.instances.delete(key); }
      for (const key of this.hosts.keys()) if (!this.visited.has(`host:${key}`)) this.hosts.delete(key);
      const effects = this.effects.splice(0); effects.forEach(effect => effect());
      const frames = [...this.frames.values()]; this.frames.clear(); frames.forEach(callback => callback());
    } while (this.dirty);
  }
  async settle() { for (let i = 0; i < 8; i++) { await Promise.resolve(); this.render(); } }
  find(label: string, type = 'Pressable', includeHidden = false) {
    const matches = this.nodes.filter(node => node.type === type && (includeHidden || !node.hidden) && node.props.accessibilityLabel === label);
    if (matches.length !== 1) throw new Error(`Expected one ${type} named ${label}; found ${matches.length}.`);
    return matches[0]!;
  }
  press(label: string) { const node = this.find(label); if (node.props.disabled) throw new Error(`Control ${label} is disabled.`); node.props.onPress(); this.render(); }
  fill(label: string, value: string) { const node = this.find(label, 'TextInput'); this.hosts.get(node.path).value = value; node.props.onChangeText(value); this.render(); }
  /** Android back: the newest listener is asked first, as on the device. False means the app would close. */
  back() { const handled = [...this.backListeners].reverse().some(listener => listener() === true); this.render(); return handled; }
  /** Text of the node that last received screen-reader focus. */
  focusedText() { const path = this.accessibilityFocus.at(-1); return this.nodes.find(node => node.path === path)?.text ?? null; }
  /** The VoiceOver escape gesture reaches the innermost visible handler. */
  escape() {
    const handler = this.nodes.filter(node => !node.hidden && node.props.onAccessibilityEscape).at(-1);
    if (!handler) throw new Error('Nothing handles the escape gesture.');
    handler.props.onAccessibilityEscape(); this.render();
  }
  text() { return this.nodes.filter(node => !node.hidden && node.type === 'Text').map(node => node.text).join('\n'); }
  dispose() { for (const instance of this.instances.values()) instance.hooks.forEach(hook => hook.cleanup?.()); this.instances.clear(); this.hosts.clear(); this.root = null; this.nodes = []; }
}

import { SPIKE_MS, budgetMath, type BudgetSettings } from './budgetMath'

// The code pad's samples: the same jank, and the same fix, written for each
// framework. Every sample is rebuilt from the lab's settings, so the numbers
// and comments in the code always match what the phone is doing.

export type FrameworkId = 'web' | 'flutter' | 'react-native' | 'compose' | 'android-views' | 'swift'

export type Language = 'js' | 'dart' | 'tsx' | 'kotlin' | 'java' | 'swift'

export interface Framework {
  id: FrameworkId
  label: string
  language: Language
  file: string
  /** Names of the threads, for the timeline. */
  threads: { ui: string; render: string; background: string }
  /** How to move the work off the UI thread, in a few words. */
  moveWith: string
  /** Does a finger-driven scroll keep going while the UI thread is busy? */
  scrollWhenBusy: string
  /** Where to see dropped frames in your own app. */
  measureWith: string
}

export const frameworks: Framework[] = [
  {
    id: 'web',
    label: 'Web (this page)',
    language: 'js',
    file: 'jankLab.js',
    threads: { ui: 'Main thread', render: 'Compositor', background: 'Web Worker' },
    moveWith: 'A Web Worker',
    scrollWhenBusy:
      'Mostly yes: the browser scrolls on the compositor thread. Script-driven motion, like this lab, stutters.',
    measureWith: 'Chrome DevTools, Performance panel',

  },
  {
    id: 'flutter',
    label: 'Flutter',
    language: 'dart',
    file: 'feed.dart',
    threads: { ui: 'UI thread (Dart)', render: 'Raster thread', background: 'Isolate' },
    moveWith: 'Isolate.run, or one long-lived isolate',
    scrollWhenBusy: 'No: the UI thread builds every scroll frame, so the list stutters.',
    measureWith: 'Flutter DevTools, Performance view, in profile mode',

  },
  {
    id: 'react-native',
    label: 'React Native',
    language: 'tsx',
    file: 'Feed.tsx',
    threads: { ui: 'JS thread', render: 'UI thread', background: 'Native background thread' },
    moveWith: 'A native module on a background thread',
    scrollWhenBusy:
      'A native ScrollView keeps scrolling. JS-driven updates, like onScroll handlers and JS animations, stutter.',
    measureWith: 'The Perf Monitor in the dev menu (JS and UI fps)',

  },
  {
    id: 'compose',
    label: 'Kotlin (Compose)',
    language: 'kotlin',
    file: 'Feed.kt',
    threads: { ui: 'Main thread', render: 'RenderThread', background: 'Dispatchers.Default' },
    moveWith: 'A coroutine on Dispatchers.Default',
    scrollWhenBusy: 'No: touch, scroll and layout all run on the main thread.',
    measureWith: 'Android Studio profiler or a Perfetto trace, and the JankStats library',

  },
  {
    id: 'android-views',
    label: 'Java (Views)',
    language: 'java',
    file: 'FeedActivity.java',
    threads: { ui: 'Main thread', render: 'RenderThread', background: 'Executor thread' },
    moveWith: 'An ExecutorService',
    scrollWhenBusy: 'No: RecyclerView scrolls and binds rows on the main thread.',
    measureWith: 'Profile HWUI rendering in Developer options, or a Perfetto trace',

  },
  {
    id: 'swift',
    label: 'Swift (UIKit)',
    language: 'swift',
    file: 'FeedViewController.swift',
    threads: { ui: 'Main thread', render: 'Render server', background: 'Background task' },
    moveWith: 'Task.detached, or a background DispatchQueue',
    scrollWhenBusy:
      'No: UIScrollView needs the main thread. Animations already handed to Core Animation keep going.',
    measureWith: 'Instruments, Animation Hitches template',

  },
]

const fmt = (ms: number) => (Number.isInteger(ms) ? `${ms}` : ms.toFixed(1))

/** A short comment on what the frame's work does to the budget. */
export function workComment(s: BudgetSettings): string {
  const m = budgetMath(s)
  const budget = `${fmt(m.budgetMs)} ms budget`
  if (s.workMs === 0) return `no extra work: fits the ${budget}`
  if (s.workMs <= m.budgetMs) return `${s.workMs} ms fits the ${budget}, ${fmt(m.headroomMs)} ms left`
  const missed = m.vsyncsPerFrame - 1
  return `${s.workMs} ms > ${budget}: misses ${missed} vsync${missed === 1 ? '' : 's'}, ${fmt(m.steadyFps)} fps`
}

export function spikeComment(s: BudgetSettings): string {
  const m = budgetMath(s)
  if (!m.spike) return ''
  return `spike: ${m.spike.workMs} ms, the list freezes for ${Math.round(m.spike.frozenMs)} ms`
}

/** Builds a sample, one string per line. */
export function buildSample(id: FrameworkId, s: BudgetSettings): string[] {
  const w = s.workMs
  const hz = s.budgetHz
  const sp = SPIKE_MS
  const job = s.spikes ? `isSpikeFrame ? ${w + sp} : ${w}` : `${w}`
  switch (id) {
    case 'web':
      return s.offload
        ? [
            `// Every frame the main thread only moves the list.`,
            ...(s.spikes ? [`let lastSpike = 0;`] : []),
            `const worker = new Worker(new URL('./busyWorker.js', import.meta.url), { type: 'module' });`,
            `let workerBusy = false;`,
            `worker.onmessage = () => { workerBusy = false; };`,
            ``,
            `function frame(now) {`,
            `  requestAnimationFrame(frame);`,
            `  moveList(now);                     // the scroll you see`,
            `  drawFrameGraph();`,
            ...(s.spikes ? [`  const isSpikeFrame = now - lastSpike > 1000;   // true once a second`, `  if (isSpikeFrame) lastSpike = now;`] : []),
            `  if (!workerBusy) {                 // the same work, on another thread`,
            `    workerBusy = true;`,
            `    worker.postMessage(${job});${' '.repeat(Math.max(1, 20 - job.length))}// the main thread is free at once`,
            `  }`,
            `}`,
            `requestAnimationFrame(frame);`,
            ``,
            `// busyWorker.js: runs on the worker's thread`,
            `self.onmessage = (e) => {`,
            `  busyWork(e.data);`,
            `  self.postMessage('done');`,
            `};`,
          ]
        : [
            `// One requestAnimationFrame loop: everything runs on the main thread.`,
            ...(s.spikes ? [`let lastSpike = 0;`] : []),
            `function frame(now) {`,
            `  requestAnimationFrame(frame);`,
            `  moveList(now);                     // the scroll you see`,
            `  drawFrameGraph();`,
            `  busyWork(${w});${' '.repeat(Math.max(1, 25 - `${w}`.length))}// ${workComment(s)}`,
            ...(s.spikes
              ? [
                  `  if (now - lastSpike > 1000) {      // once a second`,
                  `    lastSpike = now;`,
                  `    busyWork(${sp});                    // ${spikeComment(s)}`,
                  `  }`,
                ]
              : []),
            `}`,
            `requestAnimationFrame(frame);`,
            ``,
            `function busyWork(ms) {              // keeps the CPU busy for ms`,
            `  const end = performance.now() + ms;`,
            `  while (performance.now() < end) {}`,
            `}`,
          ]

    case 'flutter':
      return s.offload
        ? [
            `class _FeedState extends State<Feed> with SingleTickerProviderStateMixin {`,
            `  late final Ticker _ticker = createTicker(_onFrame)..start();`,
            `  bool _busy = false;`,
            ``,
            `  void _onFrame(Duration elapsed) {     // UI thread, once per frame`,
            `    _scroll.jumpTo(_offsetFor(elapsed));  // the scroll you see`,
            ...(s.spikes ? [`    final isSpikeFrame = _isSpikeFrame(elapsed);   // true once a second`] : []),
            `    if (_busy) return;`,
            `    _busy = true;`,
            `    // The same work on another isolate: the UI thread returns at once.`,
            `    Isolate.run(() => busyWork(${job})).then((_) => _busy = false);`,
            `  }`,
            `}`,
            ``,
            `// Isolate.run starts a new isolate each time, which costs a few ms.`,
            `// For work every frame, keep one alive with Isolate.spawn and a SendPort.`,
          ]
        : [
            `class _FeedState extends State<Feed> with SingleTickerProviderStateMixin {`,
            `  late final Ticker _ticker = createTicker(_onFrame)..start();`,
            ...(s.spikes ? [`  int _lastSpike = 0;`] : []),
            ``,
            `  void _onFrame(Duration elapsed) {     // UI thread, once per frame`,
            `    _scroll.jumpTo(_offsetFor(elapsed));  // the scroll you see`,
            `    busyWork(${w});${' '.repeat(Math.max(1, 26 - `${w}`.length))}// ${workComment(s)}`,
            ...(s.spikes
              ? [
                  `    final now = elapsed.inMilliseconds;`,
                  `    if (now - _lastSpike > 1000) {`,
                  `      _lastSpike = now;`,
                  `      busyWork(${sp});                      // ${spikeComment(s)}`,
                  `    }`,
                ]
              : []),
            `  }`,
            `}`,
            ``,
            `void busyWork(int ms) {                 // keeps the CPU busy for ms`,
            `  final sw = Stopwatch()..start();`,
            `  while (sw.elapsedMilliseconds < ms) {}`,
            `}`,
          ]

    case 'react-native':
      return s.offload
        ? [
            `import { NativeModules } from 'react-native';`,
            `const { HeavyWork } = NativeModules;   // a Kotlin/Swift module that runs on a background thread`,
            ``,
            `function Feed() {`,
            `  const listRef = useRef<FlatList<Message>>(null);`,
            `  useEffect(() => {`,
            `    let id = 0;`,
            `    let busy = false;`,
            `    const frame = (now: number) => {   // JS thread, once per frame`,
            `      id = requestAnimationFrame(frame);`,
            `      listRef.current?.scrollToOffset({ offset: offsetFor(now), animated: false });`,
            ...(s.spikes ? [`      const isSpikeFrame = spikeDue(now);   // true once a second`] : []),
            `      if (busy) return;`,
            `      busy = true;`,
            `      HeavyWork.run(${job}).then(() => { busy = false; });   // JS thread is free at once`,
            `    };`,
            `    id = requestAnimationFrame(frame);`,
            `    return () => cancelAnimationFrame(id);`,
            `  }, []);`,
            `  return <FlatList ref={listRef} data={messages} renderItem={renderRow} />;`,
            `}`,
          ]
        : [
            `// The list is moved from JS, so a busy JS thread shows as jank.`,
            `function Feed() {`,
            `  const listRef = useRef<FlatList<Message>>(null);`,
            `  useEffect(() => {`,
            `    let id = 0;`,
            ...(s.spikes ? [`    let lastSpike = 0;`] : []),
            `    const frame = (now: number) => {   // JS thread, once per frame`,
            `      id = requestAnimationFrame(frame);`,
            `      listRef.current?.scrollToOffset({ offset: offsetFor(now), animated: false });`,
            `      busyWork(${w});${' '.repeat(Math.max(1, 23 - `${w}`.length))}// ${workComment(s)}`,
            ...(s.spikes
              ? [
                  `      if (now - lastSpike > 1000) {`,
                  `        lastSpike = now;`,
                  `        busyWork(${sp});                  // ${spikeComment(s)}`,
                  `      }`,
                ]
              : []),
            `    };`,
            `    id = requestAnimationFrame(frame);`,
            `    return () => cancelAnimationFrame(id);`,
            `  }, []);`,
            `  return <FlatList ref={listRef} data={messages} renderItem={renderRow} />;`,
            `}`,
          ]

    case 'compose':
      return s.offload
        ? [
            `@Composable`,
            `fun Feed(messages: List<Message>) {`,
            `    val listState = rememberLazyListState()`,
            `    val scope = rememberCoroutineScope()`,
            `    val busy = remember { AtomicBoolean(false) }`,
            `    LaunchedEffect(Unit) {`,
            `        while (true) {`,
            `            withFrameMillis { now ->            // main thread, once per frame`,
            `                listState.dispatchRawDelta(speed)  // the scroll you see`,
            ...(s.spikes ? [`                val isSpikeFrame = spikeDue(now)   // true once a second`] : []),
            `                if (busy.compareAndSet(false, true)) {`,
            `                    scope.launch(Dispatchers.Default) {   // a background thread pool`,
            `                        try { busyWork(${s.spikes ? `if (isSpikeFrame) ${w + sp} else ${w}` : w}) } finally { busy.set(false) }`,
            `                    }`,
            `                }`,
            `            }`,
            `        }`,
            `    }`,
            `    LazyColumn(state = listState) { items(messages) { MessageRow(it) } }`,
            `}`,
          ]
        : [
            `@Composable`,
            `fun Feed(messages: List<Message>) {`,
            `    val listState = rememberLazyListState()`,
            `    LaunchedEffect(Unit) {`,
            ...(s.spikes ? [`        var lastSpike = 0L`] : []),
            `        while (true) {`,
            `            withFrameMillis { now ->            // main thread, once per frame`,
            `                listState.dispatchRawDelta(speed)  // the scroll you see`,
            `                busyWork(${w})${' '.repeat(Math.max(1, 23 - `${w}`.length))}// ${workComment(s)}`,
            ...(s.spikes
              ? [
                  `                if (now - lastSpike > 1000) {`,
                  `                    lastSpike = now`,
                  `                    busyWork(${sp})                 // ${spikeComment(s)}`,
                  `                }`,
                ]
              : []),
            `            }`,
            `        }`,
            `    }`,
            `    LazyColumn(state = listState) { items(messages) { MessageRow(it) } }`,
            `}`,
            ``,
            `fun busyWork(ms: Long) {                // keeps the CPU busy for ms`,
            `    val end = SystemClock.uptimeMillis() + ms`,
            `    while (SystemClock.uptimeMillis() < end) { }`,
            `}`,
          ]

    case 'android-views':
      return s.offload
        ? [
            `public class FeedActivity extends AppCompatActivity implements Choreographer.FrameCallback {`,
            `    private final ExecutorService worker = Executors.newSingleThreadExecutor();`,
            `    private final AtomicBoolean busy = new AtomicBoolean(false);`,
            ``,
            `    @Override public void doFrame(long frameTimeNanos) {   // main thread, once per frame`,
            `        Choreographer.getInstance().postFrameCallback(this);`,
            `        list.scrollBy(0, step);                              // the scroll you see`,
            ...(s.spikes ? [`        boolean isSpikeFrame = spikeDue(frameTimeNanos);     // true once a second`] : []),
            `        if (busy.compareAndSet(false, true)) {`,
            `            worker.execute(() -> {                           // the executor's own thread`,
            `                busyWork(${job});`,
            `                busy.set(false);`,
            `            });`,
            `        }`,
            `    }`,
            `}`,
          ]
        : [
            `public class FeedActivity extends AppCompatActivity implements Choreographer.FrameCallback {`,
            ...(s.spikes ? [`    private long lastSpike;`] : []),
            ``,
            `    @Override public void doFrame(long frameTimeNanos) {   // main thread, once per frame`,
            `        Choreographer.getInstance().postFrameCallback(this);`,
            `        list.scrollBy(0, step);                              // the scroll you see`,
            `        busyWork(${w});${' '.repeat(Math.max(1, 41 - `${w}`.length))}// ${workComment(s)}`,
            ...(s.spikes
              ? [
                  `        long now = frameTimeNanos / 1_000_000;`,
                  `        if (now - lastSpike > 1000) {`,
                  `            lastSpike = now;`,
                  `            busyWork(${sp});                                // ${spikeComment(s)}`,
                  `        }`,
                ]
              : []),
            `    }`,
            ``,
            `    static void busyWork(long ms) {                          // keeps the CPU busy for ms`,
            `        long end = SystemClock.uptimeMillis() + ms;`,
            `        while (SystemClock.uptimeMillis() < end) { }`,
            `    }`,
            `}`,
          ]

    case 'swift':
      return s.offload
        ? [
            `final class FeedViewController: UIViewController {`,
            `    private let tableView = UITableView()`,
            `    private var busy = false                  // only touched on the main thread`,
            ``,
            `    override func viewDidLoad() {`,
            `        super.viewDidLoad()`,
            `        let link = CADisplayLink(target: self, selector: #selector(step))`,
            `        link.preferredFrameRateRange = CAFrameRateRange(minimum: ${hz}, maximum: ${hz}, preferred: ${hz})`,
            `        link.add(to: .main, forMode: .common)`,
            `    }`,
            ``,
            `    @objc private func step(_ link: CADisplayLink) {   // main thread, once per frame`,
            `        tableView.contentOffset.y += speed            // the scroll you see`,
            ...(s.spikes ? [`        let isSpikeFrame = spikeDue(link.timestamp)   // true once a second`] : []),
            `        guard !busy else { return }`,
            `        busy = true`,
            `        Task.detached(priority: .userInitiated) {     // off the main actor`,
            `            busyWork(ms: ${s.spikes ? `isSpikeFrame ? ${w + sp} : ${w}` : w})`,
            `            await MainActor.run { self.busy = false }`,
            `        }`,
            `    }`,
            `}`,
          ]
        : [
            `final class FeedViewController: UIViewController {`,
            `    private let tableView = UITableView()`,
            ...(s.spikes ? [`    private var lastSpike: CFTimeInterval = 0`] : []),
            ``,
            `    override func viewDidLoad() {`,
            `        super.viewDidLoad()`,
            `        let link = CADisplayLink(target: self, selector: #selector(step))`,
            `        link.preferredFrameRateRange = CAFrameRateRange(minimum: ${hz}, maximum: ${hz}, preferred: ${hz})`,
            `        link.add(to: .main, forMode: .common)`,
            `    }`,
            ``,
            `    @objc private func step(_ link: CADisplayLink) {   // main thread, once per frame`,
            `        tableView.contentOffset.y += speed            // the scroll you see`,
            `        busyWork(ms: ${w})${' '.repeat(Math.max(1, 30 - `${w}`.length))}// ${workComment(s)}`,
            ...(s.spikes
              ? [
                  `        if link.timestamp - lastSpike > 1 {`,
                  `            lastSpike = link.timestamp`,
                  `            busyWork(ms: ${sp})                    // ${spikeComment(s)}`,
                  `        }`,
                ]
              : []),
            `    }`,
            `}`,
            ``,
            `func busyWork(ms: Double) {                    // keeps the CPU busy for ms`,
            `    let end = CACurrentMediaTime() + ms / 1000`,
            `    while CACurrentMediaTime() < end { }`,
            `}`,
          ]
  }
}

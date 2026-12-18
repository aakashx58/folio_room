'use client';

import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Bookmark,
  Check,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import {
  BOOKS,
  Book,
  BookCategory,
  CATEGORIES,
  coverUrl,
  matchesBookQuery,
  normalizeText,
} from '@/lib/books';

type LayoutMode = 'orbit' | 'grid';

interface SpringProp {
  p: number;
  v: number;
}

interface BookSimState {
  x: SpringProp;
  y: SpringProp;
  z: SpringProp;
  rx: SpringProp;
  ry: SpringProp;
  rz: SpringProp;
  s: SpringProp;
  o: SpringProp;
  open: SpringProp;
}

const STIFFNESS: Record<keyof BookSimState, number> = {
  x: 120,
  y: 120,
  z: 140,
  rx: 160,
  ry: 160,
  rz: 120,
  s: 170,
  o: 90,
  open: 110,
};

const DAMPING: Record<keyof BookSimState, number> = {
  x: 17,
  y: 17,
  z: 20,
  rx: 18,
  ry: 18,
  rz: 15,
  s: 21,
  o: 19,
  open: 20,
};

const THROW_TOASTS = [
  'Nice throw.',
  'It always comes back.',
  'Gravity: optional.',
];

interface RingLUT {
  xs: Float32Array;
  ys: Float32Array;
  cum: Float32Array;
  samples: number;
}

function buildRingLUT(w: number, h: number): RingLUT {
  const samples = 720;
  const xs = new Float32Array(samples + 1);
  const ys = new Float32Array(samples + 1);
  const cum = new Float32Array(samples + 1);

  const cx = w * 0.5;
  const cy = h * 0.53;
  const isMobile = w < 760;
  const rx = isMobile ? w * 0.5 : w * 0.42;
  const ry = isMobile ? h * 0.42 : h * 0.43;

  let total = 0;
  for (let i = 0; i <= samples; i++) {
    const theta = (i / samples) * Math.PI * 2 - Math.PI / 2;
    const c = Math.cos(theta);
    const s = Math.sin(theta);
    const px = cx + rx * Math.sign(c) * Math.pow(Math.abs(c), 0.5);
    const py = cy + ry * Math.sign(s) * Math.pow(Math.abs(s), 0.5);
    xs[i] = px;
    ys[i] = py;
    if (i > 0) {
      total += Math.hypot(px - xs[i - 1], py - ys[i - 1]);
    }
    cum[i] = total;
  }

  if (total > 0) {
    for (let i = 0; i <= samples; i++) {
      cum[i] /= total;
    }
  }

  return { xs, ys, cum, samples };
}

function sampleRing(lut: RingLUT, uRaw: number): { x: number; y: number } {
  const u = ((uRaw % 1) + 1) % 1;
  const { cum, xs, ys, samples } = lut;
  let lo = 0;
  let hi = samples;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (cum[mid] < u) lo = mid + 1;
    else hi = mid;
  }
  const idx = Math.max(1, lo);
  const prev = cum[idx - 1];
  const next = cum[idx];
  const span = next - prev || 1;
  const frac = (u - prev) / span;
  return {
    x: xs[idx - 1] + (xs[idx] - xs[idx - 1]) * frac,
    y: ys[idx - 1] + (ys[idx] - ys[idx - 1]) * frac,
  };
}

function getBookDimensions(w: number) {
  const bw =
    w < 760
      ? Math.min(w * 0.3, 140)
      : Math.max(130, Math.min(w * 0.128, 230));
  const bh = bw * 1.327;
  const d = bw * 0.085;
  return { bw, bh, d };
}

function createInitialSimState(w: number, h: number, book: Book): BookSimState {
  const cx = w * 0.5;
  const cy = h * 0.48;
  return {
    x: { p: cx, v: 0 },
    y: { p: cy, v: 0 },
    z: { p: -40, v: 0 },
    rx: { p: 0, v: 0 },
    ry: { p: 0, v: 0 },
    rz: { p: book.baseTilt, v: 0 },
    s: { p: 0.15, v: 0 },
    o: { p: 0, v: 0 },
    open: { p: 0, v: 0 },
  };
}

function HighlightedMatch({ text, query }: { text: string; query: string }) {
  const trimmed = query.trim();
  if (!trimmed) return <>{text}</>;

  const normQuery = normalizeText(trimmed);
  if (!normQuery) return <>{text}</>;

  // Build index map from normalized characters back to original indices
  const chars = Array.from(text);
  let normStr = '';
  const mapIdx: number[] = [];
  let charOffset = 0;

  for (const ch of chars) {
    const stripped = normalizeText(ch);
    for (let k = 0; k < stripped.length; k++) {
      normStr += stripped[k];
      mapIdx.push(charOffset);
    }
    charOffset += ch.length;
  }

  const matchStartNorm = normStr.indexOf(normQuery);
  if (matchStartNorm === -1) return <>{text}</>;

  const origStart = mapIdx[matchStartNorm];
  const lastNormIdx = matchStartNorm + normQuery.length - 1;
  const lastCharStart = mapIdx[lastNormIdx];

  // Advance to end of that original grapheme
  let origEnd = lastCharStart + 1;
  while (origEnd < text.length && /[\u0300-\u036f]/.test(text[origEnd])) {
    origEnd++;
  }

  return (
    <>
      {text.slice(0, origStart)}
      <mark className="bg-[#ffe066] text-[#141414] rounded-[2px] px-[1px]">
        {text.slice(origStart, origEnd)}
      </mark>
      {text.slice(origEnd)}
    </>
  );
}

interface FlyingCover {
  id: string;
  book: Book;
  startX: number;
  startY: number;
  endX: number;
  endY: number;
  w: number;
  h: number;
}

export default function FolioRoom() {
  const [layout, setLayout] = useState<LayoutMode>('orbit');
  const [activeCategory, setActiveCategory] = useState<BookCategory | null>(
    null
  );
  const [searchQuery, setSearchQuery] = useState('');
  const [searchFocused, setSearchFocused] = useState(false);
  const [searchHighlightIdx, setSearchHighlightIdx] = useState(0);

  const [focusIdx, setFocusIdx] = useState<number | null>(null);
  const [focusOpen, setFocusOpen] = useState(false);

  const [shelfIds, setShelfIds] = useState<string[]>([]);
  const [shelfDropdownOpen, setShelfDropdownOpen] = useState(false);
  const [shelfBump, setShelfBump] = useState(false);
  const [flyingCovers, setFlyingCovers] = useState<FlyingCover[]>([]);

  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [tooltip, setTooltip] = useState<{
    title: string;
    author: string;
    x: number;
    y: number;
    visible: boolean;
  }>({ title: '', author: '', x: 0, y: 0, visible: false });

  // Mini book state (flips every 2.6s)
  const [miniFlipCount, setMiniFlipCount] = useState(0);
  const [miniFrontBookIdx, setMiniFrontBookIdx] = useState(0);
  const [miniBackBookIdx, setMiniBackBookIdx] = useState(1);

  // Refs for DOM & physics loop
  const stageRef = useRef<HTMLDivElement | null>(null);
  const bookElsRef = useRef<(HTMLDivElement | null)[]>([]);
  const frontFaceElsRef = useRef<(HTMLDivElement | null)[]>([]);
  const shadowElsRef = useRef<(HTMLDivElement | null)[]>([]);
  const shelfBtnRef = useRef<HTMLButtonElement | null>(null);
  const flyingElsRef = useRef<Record<string, HTMLDivElement | null>>({});
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const searchWrapperRef = useRef<HTMLDivElement | null>(null);
  const shelfWrapperRef = useRef<HTMLDivElement | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const focusTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Mutable simulation state (read/written by 1 rAF loop)
  const simRef = useRef<{
    viewportW: number;
    viewportH: number;
    lut: RingLUT;
    books: BookSimState[];
    order: number[];
    tilts: number[];
    phase: number;
    phaseV: number;
    mx: number;
    my: number;
    ptrX: number;
    ptrY: number;
    ptrActive: boolean;
    hoveredIdx: number | null;
    dragIdx: number | null;
    dragStartX: number;
    dragStartY: number;
    dragOffsetX: number;
    dragOffsetY: number;
    dragLastX: number;
    dragLastY: number;
    dragVx: number;
    dragVy: number;
    dragMoved: boolean;
    stageDrag: boolean;
    stageLastX: number;
    startTime: number;
    layout: LayoutMode;
    activeMask: boolean[];
    focusIdx: number | null;
    focusOpen: boolean;
    throwToastIdx: number;
  } | null>(null);

  // Sync React state -> simulation refs
  const activeMask = useMemo(() => {
    return BOOKS.map((book) => {
      const catOk = !activeCategory || book.category === activeCategory;
      const queryOk = matchesBookQuery(book, searchQuery);
      return catOk && queryOk;
    });
  }, [activeCategory, searchQuery]);

  const activeBooksList = useMemo(
    () => BOOKS.filter((_, i) => activeMask[i]),
    [activeMask]
  );

  const searchResults = useMemo(() => {
    if (!searchQuery.trim()) return [];
    return BOOKS.filter((book) => matchesBookQuery(book, searchQuery));
  }, [searchQuery]);

  const shelfBooks = useMemo(
    () =>
      shelfIds
        .map((id) => BOOKS.find((b) => b.id === id))
        .filter((b): b is Book => Boolean(b)),
    [shelfIds]
  );

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => {
      setToastMsg(null);
    }, 2200);
  }, []);

  // Persist shelf in localStorage
  useEffect(() => {
    let active = true;
    queueMicrotask(() => {
      if (!active) return;
      try {
        const raw = window.localStorage.getItem('folio_room_shelf');
        if (raw) {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed)) {
            setShelfIds(
              parsed.filter((v): v is string => typeof v === 'string')
            );
          }
        }
      } catch {
        // ignore storage errors
      }
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    try {
      window.localStorage.setItem('folio_room_shelf', JSON.stringify(shelfIds));
    } catch {
      // ignore storage errors
    }
  }, [shelfIds]);

  // Body focus class sync
  useEffect(() => {
    if (focusIdx !== null) {
      document.body.classList.add('focus');
    } else {
      document.body.classList.remove('focus');
    }
    return () => {
      document.body.classList.remove('focus');
    };
  }, [focusIdx]);

  // Sync focus timing (open cover 650ms after opening book)
  const openFocusBook = useCallback((index: number) => {
    if (focusTimerRef.current) clearTimeout(focusTimerRef.current);
    setFocusIdx(index);
    setFocusOpen(false);
    setSearchFocused(false);
    setShelfDropdownOpen(false);
    setTooltip((t) => (t.visible ? { ...t, visible: false } : t));
    focusTimerRef.current = setTimeout(() => {
      setFocusOpen(true);
    }, 650);
  }, []);

  const closeFocusBook = useCallback(() => {
    if (focusTimerRef.current) clearTimeout(focusTimerRef.current);
    setFocusOpen(false);
    setFocusIdx(null);
  }, []);

  const stepFocusBook = useCallback(
    (dir: 1 | -1) => {
      if (focusIdx === null) return;
      const pool = activeBooksList.length > 0 ? activeBooksList : BOOKS;
      const pos = pool.findIndex((b) => b.index === focusIdx);
      const nextPos =
        pos === -1 ? 0 : (pos + dir + pool.length) % pool.length;
      openFocusBook(pool[nextPos].index);
    },
    [activeBooksList, focusIdx, openFocusBook]
  );

  // Sync React flags into simRef and trigger velocity kicks on layout changes
  useEffect(() => {
    const sim = simRef.current;
    if (!sim) return;
    if (sim.layout !== layout) {
      sim.layout = layout;
      // Kick velocities so layouts morph with energy
      for (let i = 0; i < sim.books.length; i++) {
        const seed = BOOKS[i].seed;
        sim.books[i].z.v += (seed - 0.5) * 420;
        sim.books[i].rz.v += (seed - 0.5) * 160;
      }
    }
  }, [layout]);

  useEffect(() => {
    const sim = simRef.current;
    if (!sim) return;
    sim.activeMask = activeMask;
  }, [activeMask]);

  useEffect(() => {
    const sim = simRef.current;
    if (!sim) return;
    sim.focusIdx = focusIdx;
    sim.focusOpen = focusOpen;
  }, [focusIdx, focusOpen]);

  // Mini book flip every 2.6 seconds
  useEffect(() => {
    let swapTimer: ReturnType<typeof setTimeout> | null = null;
    const interval = setInterval(() => {
      setMiniFlipCount((prev) => {
        const next = prev + 1;
        const nextIsBack = next % 2 === 1;
        // Prepare the upcoming face right before flipping, then update the hidden face after flip
        const upcomingIdx = next % BOOKS.length;
        if (nextIsBack) {
          setMiniBackBookIdx(upcomingIdx);
        } else {
          setMiniFrontBookIdx(upcomingIdx);
        }
        return next;
      });
    }, 2600);

    return () => {
      clearInterval(interval);
      if (swapTimer) clearTimeout(swapTimer);
    };
  }, []);

  // Shuffle ring on mini book click
  const handleShuffleRing = useCallback(() => {
    const sim = simRef.current;
    if (!sim) return;

    // Fisher-Yates shuffle on order
    const nextOrder = [...sim.order];
    for (let i = nextOrder.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const tmp = nextOrder[i];
      nextOrder[i] = nextOrder[j];
      nextOrder[j] = tmp;
    }
    sim.order = nextOrder;

    // Randomize tilts & kick velocities
    for (let i = 0; i < sim.books.length; i++) {
      sim.tilts[i] = (Math.random() - 0.5) * 34;
      sim.books[i].z.v += (Math.random() - 0.5) * 520;
      sim.books[i].rz.v += (Math.random() - 0.5) * 260;
      sim.books[i].ry.v += (Math.random() - 0.5) * 140;
    }
    sim.phaseV += 0.85;
    showToast('Shelf shuffled');
  }, [showToast]);

  // Add/toggle shelf with arc fly animation
  const handleAddToShelf = useCallback(
    (book: Book) => {
      const alreadySaved = shelfIds.includes(book.id);
      if (alreadySaved) {
        setShelfIds((prev) => prev.filter((id) => id !== book.id));
        showToast('Removed from shelf');
        return;
      }

      setShelfIds((prev) => [book.id, ...prev]);
      setShelfBump(true);
      setTimeout(() => setShelfBump(false), 420);

      const frontEl = frontFaceElsRef.current[book.index];
      const shelfEl = shelfBtnRef.current;

      if (!frontEl || !shelfEl) return;

      const startRect = frontEl.getBoundingClientRect();
      const endRect = shelfEl.getBoundingClientRect();
      const cloneId = `${book.id}-${Date.now()}`;

      const startX = startRect.left + startRect.width / 2;
      const startY = startRect.top + startRect.height / 2;
      const endX = endRect.left + endRect.width / 2;
      const endY = endRect.top + endRect.height / 2;
      const w = startRect.width;
      const h = startRect.height;

      setFlyingCovers((prev) => [
        ...prev,
        { id: cloneId, book, startX, startY, endX, endY, w, h },
      ]);

      const duration = 900;
      const t0 = performance.now();
      const ctrlX = (startX + endX) * 0.5 - 60;
      const ctrlY = Math.min(startY, endY) - 140;

      const tickFly = (now: number) => {
        const el = flyingElsRef.current[cloneId];
        const rawT = Math.min(1, (now - t0) / duration);
        const t =
          rawT < 0.5
            ? 4 * rawT * rawT * rawT
            : 1 - Math.pow(-2 * rawT + 2, 3) / 2;

        const inv = 1 - t;
        const x = inv * inv * startX + 2 * inv * t * ctrlX + t * t * endX;
        const y = inv * inv * startY + 2 * inv * t * ctrlY + t * t * endY;
        const scale = 1 - 0.92 * t;
        const rot = 340 * t;
        const opacity = rawT > 0.85 ? 1 - (rawT - 0.85) / 0.15 : 1;

        if (el) {
          el.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(
            1
          )}px, 0) rotate(${rot.toFixed(1)}deg) scale(${scale.toFixed(4)})`;
          el.style.opacity = `${opacity.toFixed(3)}`;
        }

        if (rawT < 1) {
          requestAnimationFrame(tickFly);
        } else {
          delete flyingElsRef.current[cloneId];
          setFlyingCovers((prev) => prev.filter((fc) => fc.id !== cloneId));
        }
      };

      requestAnimationFrame(tickFly);
    },
    [shelfIds, showToast]
  );

  // Keyboard shortcuts: '/', Escape, ArrowLeft, ArrowRight
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isInput =
        target?.tagName === 'INPUT' || target?.tagName === 'TEXTAREA';

      if (e.key === '/' && !isInput && focusIdx === null) {
        e.preventDefault();
        searchInputRef.current?.focus();
        setSearchFocused(true);
        return;
      }

      if (e.key === 'Escape') {
        if (focusIdx !== null) {
          closeFocusBook();
        } else if (searchFocused) {
          searchInputRef.current?.blur();
          setSearchFocused(false);
        } else if (shelfDropdownOpen) {
          setShelfDropdownOpen(false);
        }
        return;
      }

      if (focusIdx !== null && !isInput) {
        if (e.key === 'ArrowRight') {
          e.preventDefault();
          stepFocusBook(1);
        } else if (e.key === 'ArrowLeft') {
          e.preventDefault();
          stepFocusBook(-1);
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    closeFocusBook,
    focusIdx,
    searchFocused,
    shelfDropdownOpen,
    stepFocusBook,
  ]);

  // Close search / shelf dropdowns on outside click
  useEffect(() => {
    const onDocDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        searchWrapperRef.current &&
        !searchWrapperRef.current.contains(target)
      ) {
        setSearchFocused(false);
      }
      if (
        shelfWrapperRef.current &&
        !shelfWrapperRef.current.contains(target)
      ) {
        setShelfDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocDown);
    return () => document.removeEventListener('mousedown', onDocDown);
  }, []);

  // Main single requestAnimationFrame spring physics loop
  useEffect(() => {
    const w = window.innerWidth;
    const h = window.innerHeight;
    const lut = buildRingLUT(w, h);

    simRef.current = {
      viewportW: w,
      viewportH: h,
      lut,
      books: BOOKS.map((b) => createInitialSimState(w, h, b)),
      order: BOOKS.map((b) => b.index),
      tilts: BOOKS.map((b) => b.baseTilt),
      phase: 0,
      phaseV: 0,
      mx: 0.5,
      my: 0.5,
      ptrX: w * 0.5,
      ptrY: h * 0.5,
      ptrActive: false,
      hoveredIdx: null,
      dragIdx: null,
      dragStartX: 0,
      dragStartY: 0,
      dragOffsetX: 0,
      dragOffsetY: 0,
      dragLastX: 0,
      dragLastY: 0,
      dragVx: 0,
      dragVy: 0,
      dragMoved: false,
      stageDrag: false,
      stageLastX: 0,
      startTime: performance.now(),
      layout,
      activeMask,
      focusIdx,
      focusOpen,
      throwToastIdx: 0,
    };

    const onResize = () => {
      const sim = simRef.current;
      if (!sim) return;
      sim.viewportW = window.innerWidth;
      sim.viewportH = window.innerHeight;
      sim.lut = buildRingLUT(sim.viewportW, sim.viewportH);
    };

    const onWindowPointerMove = (e: PointerEvent) => {
      const sim = simRef.current;
      if (!sim) return;

      sim.ptrX = e.clientX;
      sim.ptrY = e.clientY;
      sim.mx = e.clientX / Math.max(1, sim.viewportW);
      sim.my = e.clientY / Math.max(1, sim.viewportH);
      sim.ptrActive = e.pointerType !== 'touch';

      if (sim.dragIdx !== null) {
        const dx = e.clientX - sim.dragLastX;
        const dy = e.clientY - sim.dragLastY;
        sim.dragVx = sim.dragVx * 0.45 + dx * 0.55;
        sim.dragVy = sim.dragVy * 0.45 + dy * 0.55;
        sim.dragLastX = e.clientX;
        sim.dragLastY = e.clientY;

        if (
          !sim.dragMoved &&
          Math.hypot(e.clientX - sim.dragStartX, e.clientY - sim.dragStartY) >= 6
        ) {
          sim.dragMoved = true;
          const el = bookElsRef.current[sim.dragIdx];
          el?.classList.add('dragging');
          setTooltip((t) => (t.visible ? { ...t, visible: false } : t));
        }

        if (sim.dragMoved) {
          const bState = sim.books[sim.dragIdx];
          bState.x.p = e.clientX - sim.dragOffsetX;
          bState.y.p = e.clientY - sim.dragOffsetY;
        }
      } else if (sim.stageDrag) {
        const dx = e.clientX - sim.stageLastX;
        sim.stageLastX = e.clientX;
        sim.phaseV += dx * 0.0025;
      } else if (
        sim.hoveredIdx !== null &&
        sim.focusIdx === null &&
        e.pointerType !== 'touch'
      ) {
        const b = BOOKS[sim.hoveredIdx];
        setTooltip({
          title: b.title,
          author: b.author,
          x: e.clientX,
          y: e.clientY,
          visible: true,
        });
      }
    };

    const onWindowPointerUp = () => {
      const sim = simRef.current;
      if (!sim) return;

      if (sim.dragIdx !== null) {
        const idx = sim.dragIdx;
        const el = bookElsRef.current[idx];
        el?.classList.remove('dragging');
        const wasMoved = sim.dragMoved;
        const vx = sim.dragVx;
        const vy = sim.dragVy;

        sim.dragIdx = null;
        sim.dragMoved = false;

        if (wasMoved) {
          const bState = sim.books[idx];
          bState.x.v = vx * 60;
          bState.y.v = vy * 60;
          bState.rz.v += vx * 12;

          const msg = THROW_TOASTS[sim.throwToastIdx % THROW_TOASTS.length];
          sim.throwToastIdx++;
          showToast(msg);
        } else {
          openFocusBook(idx);
        }
      }

      sim.stageDrag = false;
    };

    const onWheel = (e: WheelEvent) => {
      const sim = simRef.current;
      if (!sim) return;
      if (sim.focusIdx !== null || sim.layout !== 'orbit') return;
      // Don't hijack scroll inside dropdowns
      const target = e.target as HTMLElement | null;
      if (target?.closest('[data-scrollable="true"]')) return;
      const delta = Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
      sim.phaseV += delta * 0.00009;
    };

    window.addEventListener('resize', onResize);
    window.addEventListener('pointermove', onWindowPointerMove);
    window.addEventListener('pointerup', onWindowPointerUp);
    window.addEventListener('pointercancel', onWindowPointerUp);
    window.addEventListener('wheel', onWheel, { passive: true });

    let rafId = 0;
    let lastTime = performance.now();

    const step = (now: number) => {
      const sim = simRef.current;
      if (!sim) return;

      const rawDt = (now - lastTime) / 1000;
      lastTime = now;
      const dt = Math.min(Math.max(rawDt, 0.001), 0.033);
      const elapsed = (now - sim.startTime) / 1000;

      const W = sim.viewportW;
      const H = sim.viewportH;
      const { bw, bh } = getBookDimensions(W);

      // Update orbit phase
      if (sim.focusIdx === null && sim.layout === 'orbit') {
        sim.phase += (0.035 + sim.phaseV) * dt;
      }
      sim.phaseV *= Math.pow(0.93, dt * 60);

      // Build active slot mapping respecting shuffle order
      const activeOrdered = sim.order.filter((idx) => sim.activeMask[idx]);
      const activeCount = activeOrdered.length;
      const slotOf = new Int16Array(BOOKS.length).fill(-1);
      for (let k = 0; k < activeCount; k++) {
        slotOf[activeOrdered[k]] = k;
      }

      const isMobile = W < 760;
      const springKeys: (keyof BookSimState)[] = [
        'x',
        'y',
        'z',
        'rx',
        'ry',
        'rz',
        's',
        'o',
        'open',
      ];
      const hSub = dt / 4;

      const depthSort: { idx: number; score: number }[] = [];

      for (let i = 0; i < BOOKS.length; i++) {
        const book = BOOKS[i];
        const bState = sim.books[i];
        const tilt = sim.tilts[i];

        // Intro stagger release: 0.25s + i * 0.07s
        const released = elapsed >= 0.25 + i * 0.07;

        let tx = W * 0.5;
        let ty = H * 0.48;
        let tz = -40;
        let trx = 0;
        let try_ = 0;
        let trz = tilt;
        let ts = 0.15;
        let to = 0;
        let topen = 0;

        if (sim.focusIdx !== null) {
          // Focus mode
          if (i === sim.focusIdx) {
            if (!isMobile) {
              ts = Math.min(1.6, (0.56 * H) / bh);
              tx = Math.max(
                bw * ts * 1.5 + 30,
                0.53 * W - (bw * ts) / 2 - 24
              );
              ty = 0.5 * H;
            } else {
              ts = Math.min(1.05, (0.3 * H) / bh);
              tx = sim.focusOpen ? 0.5 * W + bw * ts * 0.42 : 0.5 * W;
              ty = 0.34 * H;
            }
            tz = 120;
            trz = 0;
            try_ = -12 + (sim.mx - 0.5) * 8;
            trx = (sim.my - 0.5) * -6;
            to = 1;
            topen = sim.focusOpen ? 0.92 : 0.08;
          } else {
            // Other books fly outward along their angle from center
            const angle = Math.atan2(
              bState.y.p - H * 0.5,
              bState.x.p - W * 0.5
            );
            tx = W * 0.5 + Math.cos(angle) * (W * 0.62 + bw);
            ty = H * 0.5 + Math.sin(angle) * (H * 0.62 + bh);
            tz = -120;
            ts = 0.72;
            to = 0;
            trz = tilt * 1.4;
          }
        } else if (!released) {
          // Still waiting at hero headline center during intro burst
          tx = W * 0.5;
          ty = H * 0.48;
          ts = 0.15;
          to = 0;
          trz = tilt;
        } else if (sim.dragIdx === i && sim.dragMoved) {
          // Dragged directly by pointer
          tx = bState.x.p;
          ty = bState.y.p;
          tz = 110;
          ts = 1.1;
          trz = tilt + sim.dragVx * 2.2;
          try_ = Math.max(-45, Math.min(45, sim.dragVx * 3));
          trx = Math.max(-45, Math.min(45, -sim.dragVy * 3));
          to = 1;
          topen = 0;
        } else if (slotOf[i] === -1) {
          // Inactive (filtered out): fall below screen
          tx = bState.x.p;
          ty = H + 1.2 * bh;
          tz = -60;
          ts = 0.85;
          to = 0;
          trz = tilt + 28;
        } else if (sim.layout === 'grid') {
          // Grid layout
          const k = slotOf[i];
          const cols = isMobile ? 3 : 6;
          const rows = Math.ceil(activeCount / cols);
          ts = Math.min(0.78, (0.24 * H) / bh);
          if (isMobile && rows > 2) {
            ts = Math.min(ts, (0.54 * H) / (rows * bh * 1.22));
          }
          const gapX = bw * ts * 1.28;
          const gapY = bh * ts * 1.22;
          const col = k % cols;
          const row = Math.floor(k / cols);
          const itemsInRow =
            row === rows - 1 ? activeCount - row * cols : cols;

          tx =
            W * 0.5 +
            (col - (itemsInRow - 1) / 2) * gapX +
            (sim.mx - 0.5) * -14;
          ty =
            H * 0.66 +
            (row - (rows - 1) / 2) * gapY +
            (sim.my - 0.5) * -10;
          tz = 0;
          trz = tilt * 0.22;
          trx = (sim.my - 0.5) * -12;
          try_ = (sim.mx - 0.5) * 16;
          to = 1;
          topen = 0;

          if (sim.hoveredIdx === i) {
            tz = 70;
            ts *= 1.07;
            trz *= 0.45;
            topen = 0.06;
          }
        } else {
          // Orbit layout (default)
          const k = slotOf[i];
          const u = sim.phase / (Math.PI * 2) + k / Math.max(1, activeCount);
          const pt = sampleRing(sim.lut, u);
          tx = pt.x;
          ty = pt.y;
          ts = 1;
          tz = 0;
          to = 1;

          // Top clearance: rise and shrink 25% when crossing top center
          const dxTop = Math.abs(tx - W * 0.5);
          if (dxTop < 0.2 * W && ty < H * 0.53) {
            const clear = Math.pow(
              Math.cos((dxTop / (0.2 * W)) * Math.PI * 0.5),
              2
            );
            ty -= clear * (0.17 * H + 0.35 * bh);
            ts *= 1 - 0.25 * clear;
          }

          // Depth parallax
          const depth = 0.6 + book.seed * 0.8;
          tx += (sim.mx - 0.5) * -38 * depth;
          ty += (sim.my - 0.5) * -26 * depth;

          // Ambient bob & sway
          ty += Math.sin(elapsed * 0.7 + i * 1.7) * 5;
          trz = tilt + Math.sin(elapsed * 0.5 + i * 1.3) * 1.8;

          // Cursor tilt
          trx = (sim.my - 0.5) * -16;
          try_ = (sim.mx - 0.5) * 22;

          // Hover vs cursor repel
          if (sim.hoveredIdx === i) {
            tz = 70;
            ts *= 1.07;
            trz *= 0.45;
            topen = 0.06;
          } else if (sim.ptrActive) {
            const rxDist = tx - sim.ptrX;
            const ryDist = ty - sim.ptrY;
            const dist = Math.hypot(rxDist, ryDist);
            const repelR = 1.25 * bw;
            if (dist < repelR && dist > 0.001) {
              const push = (1 - dist / repelR) * 0.35 * bw;
              tx += (rxDist / dist) * push;
              ty += (ryDist / dist) * push;
            }
          }
        }

        // Integrate 4 substeps
        const targets: Record<keyof BookSimState, number> = {
          x: tx,
          y: ty,
          z: tz,
          rx: trx,
          ry: try_,
          rz: trz,
          s: ts,
          o: to,
          open: topen,
        };

        if (sim.dragIdx === i && sim.dragMoved) {
          // Pointer locks x/y directly; springs handle tilt, z, scale
          bState.x.p = tx;
          bState.y.p = ty;
          bState.x.v = 0;
          bState.y.v = 0;
          for (let sub = 0; sub < 4; sub++) {
            for (let ki = 2; ki < springKeys.length; ki++) {
              const key = springKeys[ki];
              const sp = bState[key];
              const acc =
                STIFFNESS[key] * (targets[key] - sp.p) - DAMPING[key] * sp.v;
              sp.v += acc * hSub;
              sp.p += sp.v * hSub;
            }
          }
        } else {
          for (let sub = 0; sub < 4; sub++) {
            for (let ki = 0; ki < springKeys.length; ki++) {
              const key = springKeys[ki];
              const sp = bState[key];
              const acc =
                STIFFNESS[key] * (targets[key] - sp.p) - DAMPING[key] * sp.v;
              sp.v += acc * hSub;
              sp.p += sp.v * hSub;
            }
          }
        }

        // Apply DOM transform
        const el = bookElsRef.current[i];
        const shEl = shadowElsRef.current[i];

        if (el) {
          const px = bState.x.p - bw * 0.5;
          const py = bState.y.p - bh * 0.5;
          el.style.transform = `translate3d(${px.toFixed(2)}px, ${py.toFixed(
            2
          )}px, ${bState.z.p.toFixed(2)}px) rotateZ(${bState.rz.p.toFixed(
            2
          )}deg) rotateX(${bState.rx.p.toFixed(
            2
          )}deg) rotateY(${bState.ry.p.toFixed(2)}deg) scale(${bState.s.p.toFixed(
            4
          )})`;
          el.style.opacity = `${Math.max(0, Math.min(1, bState.o.p)).toFixed(
            3
          )}`;
          el.style.setProperty(
            '--open',
            `${Math.max(0, Math.min(1, bState.open.p)).toFixed(4)}`
          );
          const gx = Math.max(-35, Math.min(35, bState.ry.p * 1.4));
          el.style.setProperty('--gx', `${gx.toFixed(2)}%`);
        }

        if (shEl) {
          const lift = Math.max(0, bState.z.p);
          const sx = bState.x.p - bw * 0.5 + 12 + lift * 0.28;
          const sy = bState.y.p - bh * 0.5 + 18 + lift * 0.34;
          const sScale = bState.s.p * (0.94 + lift * 0.0008);
          const sOp =
            Math.max(0, Math.min(1, bState.o.p)) *
            Math.max(0.16, 0.72 - lift * 0.003);
          shEl.style.transform = `translate3d(${sx.toFixed(2)}px, ${sy.toFixed(
            2
          )}px, 0px) rotateZ(${bState.rz.p.toFixed(
            2
          )}deg) scale(${sScale.toFixed(4)})`;
          shEl.style.opacity = `${sOp.toFixed(3)}`;
          shEl.style.zIndex = '5';
        }

        const sortScore =
          bState.z.p +
          (sim.focusIdx === i ? 500 : 0) +
          (sim.dragIdx === i ? 400 : 0) +
          (sim.hoveredIdx === i ? 200 : 0) +
          bState.y.p * 0.01;
        depthSort.push({ idx: i, score: sortScore });
      }

      depthSort.sort((a, b) => a.score - b.score);
      for (let rank = 0; rank < depthSort.length; rank++) {
        const el = bookElsRef.current[depthSort[rank].idx];
        if (el) el.style.zIndex = `${10 + rank}`;
      }

      rafId = requestAnimationFrame(step);
    };

    rafId = requestAnimationFrame(step);

    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('resize', onResize);
      window.removeEventListener('pointermove', onWindowPointerMove);
      window.removeEventListener('pointerup', onWindowPointerUp);
      window.removeEventListener('pointercancel', onWindowPointerUp);
      window.removeEventListener('wheel', onWheel);
    };
    // Run once on mount; React state syncs via targeted effects above
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleStagePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    const sim = simRef.current;
    if (!sim) return;
    // Only spin or close focus if empty stage was clicked (not a book)
    if (e.target !== stageRef.current) return;
    if (sim.focusIdx !== null) {
      closeFocusBook();
      return;
    }
    if (sim.layout === 'orbit') {
      sim.stageDrag = true;
      sim.stageLastX = e.clientX;
    }
  };

  const handleBookPointerDown = (
    e: React.PointerEvent<HTMLDivElement>,
    idx: number
  ) => {
    e.stopPropagation();
    const sim = simRef.current;
    if (!sim) return;
    if (sim.focusIdx !== null) {
      if (idx === sim.focusIdx) {
        setFocusOpen((o) => !o);
      } else {
        closeFocusBook();
      }
      return;
    }

    const bState = sim.books[idx];
    sim.dragIdx = idx;
    sim.dragStartX = e.clientX;
    sim.dragStartY = e.clientY;
    sim.dragOffsetX = e.clientX - bState.x.p;
    sim.dragOffsetY = e.clientY - bState.y.p;
    sim.dragLastX = e.clientX;
    sim.dragLastY = e.clientY;
    sim.dragVx = 0;
    sim.dragVy = 0;
    sim.dragMoved = false;
  };

  const handleBookPointerEnter = (
    e: React.PointerEvent<HTMLDivElement>,
    idx: number
  ) => {
    const sim = simRef.current;
    if (!sim || sim.focusIdx !== null || sim.dragIdx !== null) return;
    if (!sim.activeMask[idx]) return;
    sim.hoveredIdx = idx;
    if (e.pointerType !== 'touch') {
      const b = BOOKS[idx];
      setTooltip({
        title: b.title,
        author: b.author,
        x: e.clientX,
        y: e.clientY,
        visible: true,
      });
    }
  };

  const handleBookPointerLeave = (idx: number) => {
    const sim = simRef.current;
    if (!sim) return;
    if (sim.hoveredIdx === idx) {
      sim.hoveredIdx = null;
      setTooltip((t) => (t.visible ? { ...t, visible: false } : t));
    }
  };

  const toggleCategory = (cat: BookCategory) => {
    setActiveCategory((prev) => (prev === cat ? null : cat));
  };

  const resetAllFilters = () => {
    setActiveCategory(null);
    setSearchQuery('');
    setLayout('orbit');
    if (focusIdx !== null) closeFocusBook();
  };

  const focusedBook = focusIdx !== null ? BOOKS[focusIdx] : null;
  const isFocusedSaved = focusedBook
    ? shelfIds.includes(focusedBook.id)
    : false;
  const showSearchDropdown = searchFocused && searchQuery.trim().length > 0;

  return (
    <main className="relative w-screen h-[100dvh] overflow-hidden select-none">
      {/* 3D Book Stage */}
      <div
        id="stage"
        ref={stageRef}
        onPointerDown={handleStagePointerDown}
        aria-label="Interactive 3D book orbit stage"
      >
        {/* Floor shadows */}
        {BOOKS.map((book, idx) => (
          <div
            key={`shadow-${book.id}`}
            ref={(el) => {
              shadowElsRef.current[idx] = el;
            }}
            className="book-shadow"
            aria-hidden="true"
          />
        ))}

        {/* 12 Hardcover 3D Books */}
        {BOOKS.map((book, idx) => {
          const isActive = activeMask[idx];
          return (
            <div
              key={book.id}
              ref={(el) => {
                bookElsRef.current[idx] = el;
              }}
              className={`book ${!isActive && focusIdx === null ? 'is-inactive' : ''}`}
              onPointerDown={(e) => handleBookPointerDown(e, idx)}
              onPointerEnter={(e) => handleBookPointerEnter(e, idx)}
              onPointerLeave={() => handleBookPointerLeave(idx)}
              role="button"
              tabIndex={isActive && focusIdx === null ? 0 : -1}
              aria-label={`${book.title} by ${book.author}`}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  openFocusBook(idx);
                }
              }}
            >
              <div className="b3d">
                {/* Back cover */}
                <div
                  className="face back"
                  style={{ backgroundColor: book.spine }}
                />

                {/* Spine */}
                <div
                  className="face spine"
                  style={{ backgroundColor: book.spine }}
                />

                {/* Fore-edge, top-edge, bottom-edge page blocks */}
                <div className="face fore" />
                <div className="face top-edge" />
                <div className="face bottom-edge" />

                {/* First interior page */}
                <div className="face page1">
                  <div>
                    <div
                      className="uppercase tracking-[0.14em] text-[#86827a] font-medium"
                      style={{ fontSize: 'calc(var(--w) * 0.044)' }}
                    >
                      {book.category}
                    </div>
                    <div
                      className="font-display font-semibold tracking-[-0.03em] leading-[1.06] text-[#141414]"
                      style={{
                        fontSize: 'calc(var(--w) * 0.092)',
                        marginTop: 'calc(var(--w) * 0.035)',
                      }}
                    >
                      {book.title}
                    </div>
                    <div
                      className="text-[#5c5851] leading-[1.45]"
                      style={{
                        fontSize: 'calc(var(--w) * 0.048)',
                        marginTop: 'calc(var(--w) * 0.065)',
                      }}
                    >
                      {book.note}
                    </div>
                  </div>
                  <div
                    className="flex items-center justify-between border-t border-[rgba(20,20,20,0.1)] text-[#86827a]"
                    style={{
                      fontSize: 'calc(var(--w) * 0.042)',
                      paddingTop: 'calc(var(--w) * 0.04)',
                    }}
                  >
                    <span>{book.author}</span>
                    <span className="tabular-nums">{book.year}</span>
                  </div>
                </div>

                {/* Front cover (with cover image, hinge crease, sheen & reverse endpaper) */}
                <div
                  className="face front"
                  ref={(el) => {
                    frontFaceElsRef.current[idx] = el;
                  }}
                >
                  <div
                    className="cv"
                    style={{ backgroundColor: book.cover }}
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={coverUrl(book.id, 900)}
                      alt={`${book.title} cover`}
                      className="w-full h-full object-cover block pointer-events-none"
                      draggable={false}
                      referrerPolicy="no-referrer"
                    />
                    <div className="crease" />
                    <div className="sheen" />
                  </div>
                  <div
                    className="inside"
                    style={{ backgroundColor: book.endpaper }}
                  >
                    <div className="w-full h-full flex flex-col justify-between p-[10%] opacity-25 text-[#f4f1ea] mix-blend-difference">
                      <span
                        className="uppercase tracking-[0.18em] font-medium"
                        style={{ fontSize: 'calc(var(--w) * 0.036)' }}
                      >
                        Folio Room
                      </span>
                      <span
                        className="tabular-nums"
                        style={{ fontSize: 'calc(var(--w) * 0.036)' }}
                      >
                        Ex Libris · {book.year}
                      </span>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Top Bar */}
      <header className="top-bar-layer fixed top-0 inset-x-0 z-30 px-4 sm:px-7 pt-4 sm:pt-5 pointer-events-none">
        <div className="max-w-[1600px] mx-auto grid grid-cols-[1fr_auto] md:grid-cols-[200px_1fr_200px] items-start gap-y-2.5 gap-x-3">
          {/* Left counter (hidden <760px) */}
          <div className="hidden md:flex items-center h-[38px] text-[13px] font-medium text-[#86827a] tabular-nums whitespace-nowrap">
            2,400 books · 186 curators
          </div>

          {/* Wordmark + Pill Search Bar */}
          <div className="contents md:flex md:flex-col md:items-center md:gap-2.5">
            <button
              type="button"
              onClick={resetAllFilters}
              className="pointer-events-auto justify-self-start md:justify-self-center font-display font-bold text-[25px] leading-[0.86] tracking-[-0.04em] text-[#141414] text-left md:text-center cursor-pointer hover:opacity-75 transition-opacity"
            >
              <span className="block">Folio</span>
              <span className="block">Room</span>
            </button>

            <div
              ref={searchWrapperRef}
              className="pointer-events-auto col-span-2 md:col-span-1 order-3 md:order-none justify-self-center relative w-full max-w-[340px]"
            >
              <div className="flex items-center h-[38px] px-3.5 rounded-full bg-[rgba(251,250,246,0.86)] backdrop-blur-md border border-[var(--line)] shadow-[0_2px_12px_rgba(20,20,20,0.04)] focus-within:border-[rgba(20,20,20,0.3)] transition-colors">
                <Search className="w-3.5 h-3.5 text-[#86827a] shrink-0 mr-2" />
                <input
                  ref={searchInputRef}
                  type="text"
                  value={searchQuery}
                  onChange={(e) => {
                    setSearchQuery(e.target.value);
                    setSearchHighlightIdx(0);
                    setSearchFocused(true);
                  }}
                  onFocus={() => setSearchFocused(true)}
                  onKeyDown={(e) => {
                    if (!showSearchDropdown) return;
                    if (e.key === 'ArrowDown') {
                      e.preventDefault();
                      setSearchHighlightIdx((prev) =>
                        searchResults.length > 0
                          ? (prev + 1) % searchResults.length
                          : 0
                      );
                    } else if (e.key === 'ArrowUp') {
                      e.preventDefault();
                      setSearchHighlightIdx((prev) =>
                        searchResults.length > 0
                          ? (prev - 1 + searchResults.length) %
                            searchResults.length
                          : 0
                      );
                    } else if (e.key === 'Enter') {
                      e.preventDefault();
                      const chosen = searchResults[searchHighlightIdx];
                      if (chosen) {
                        openFocusBook(chosen.index);
                      }
                    }
                  }}
                  placeholder="Search 2,400 design books"
                  aria-label="Search 2,400 design books"
                  className="w-full bg-transparent text-[13px] text-[#141414] placeholder:text-[#86827a] focus:outline-none"
                />
                {searchQuery ? (
                  <button
                    type="button"
                    onClick={() => {
                      setSearchQuery('');
                      searchInputRef.current?.focus();
                    }}
                    className="ml-1.5 p-0.5 text-[#86827a] hover:text-[#141414]"
                    aria-label="Clear search"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                ) : (
                  <kbd className="ml-2 px-1.5 py-0.5 text-[10px] font-medium text-[#86827a] bg-[rgba(20,20,20,0.05)] rounded border border-[rgba(20,20,20,0.08)] leading-none shrink-0">
                    /
                  </kbd>
                )}
              </div>

              {/* Search results dropdown */}
              {showSearchDropdown && (
                <div
                  data-scrollable="true"
                  className="absolute left-0 right-0 mt-2 rounded-2xl bg-[#fbfaf6] border border-[var(--line)] shadow-[0_18px_40px_rgba(20,20,20,0.12)] overflow-hidden max-h-[320px] overflow-y-auto z-50"
                >
                  {searchResults.length === 0 ? (
                    <div className="px-4 py-5 text-[13px] text-[#86827a] text-center">
                      No books match &ldquo;{searchQuery}&rdquo;
                    </div>
                  ) : (
                    <div className="py-1.5">
                      {searchResults.map((book, rIdx) => {
                        const isSelected = rIdx === searchHighlightIdx;
                        return (
                          <button
                            key={book.id}
                            type="button"
                            onMouseEnter={() => setSearchHighlightIdx(rIdx)}
                            onClick={() => openFocusBook(book.index)}
                            className={`w-full flex items-center gap-3 px-3.5 py-2 text-left transition-colors cursor-pointer ${
                              isSelected
                                ? 'bg-[rgba(20,20,20,0.06)]'
                                : 'hover:bg-[rgba(20,20,20,0.04)]'
                            }`}
                          >
                            <div
                              className="w-7 h-[37px] rounded-[3px] overflow-hidden shrink-0 shadow-sm border border-[rgba(20,20,20,0.08)]"
                              style={{ backgroundColor: book.cover }}
                            >
                              {/* eslint-disable-next-line @next/next/no-img-element */}
                              <img
                                src={coverUrl(book.id, 120)}
                                alt=""
                                className="w-full h-full object-cover"
                                referrerPolicy="no-referrer"
                              />
                            </div>
                            <div className="min-w-0 flex-1">
                              <div className="text-[13px] font-medium text-[#141414] truncate">
                                <HighlightedMatch
                                  text={book.title}
                                  query={searchQuery}
                                />
                              </div>
                              <div className="text-[12px] text-[#86827a] truncate">
                                <HighlightedMatch
                                  text={book.author}
                                  query={searchQuery}
                                />{' '}
                                ·{' '}
                                <HighlightedMatch
                                  text={book.category}
                                  query={searchQuery}
                                />
                              </div>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Right: My Shelf pill */}
          <div
            ref={shelfWrapperRef}
            className="relative flex justify-end justify-self-end pointer-events-auto shrink-0"
          >
            <button
              ref={shelfBtnRef}
              type="button"
              onClick={() => setShelfDropdownOpen((o) => !o)}
              className={`h-[38px] px-4 rounded-full bg-[rgba(251,250,246,0.88)] backdrop-blur-md border border-[var(--line)] shadow-[0_2px_12px_rgba(20,20,20,0.04)] flex items-center gap-2 text-[13px] font-medium text-[#141414] hover:border-[rgba(20,20,20,0.28)] transition-all cursor-pointer whitespace-nowrap ${
                shelfBump ? 'scale-110' : 'scale-100'
              }`}
              style={{
                transitionTimingFunction: 'var(--spring)',
                transitionDuration: '360ms',
              }}
            >
              <Bookmark className="w-3.5 h-3.5" />
              <span>My Shelf</span>
              <span className="tabular-nums text-[12px] px-1.5 py-0.5 rounded-full bg-[rgba(20,20,20,0.07)] text-[#141414] leading-none">
                {shelfBooks.length}
              </span>
            </button>

            {shelfDropdownOpen && (
              <div
                data-scrollable="true"
                className="absolute right-0 top-[46px] w-[280px] rounded-2xl bg-[#fbfaf6] border border-[var(--line)] shadow-[0_20px_48px_rgba(20,20,20,0.14)] overflow-hidden z-50"
              >
                <div className="px-4 py-3 border-b border-[var(--line)] flex items-center justify-between">
                  <span className="text-[12px] font-semibold text-[#141414]">
                    Saved to My Shelf
                  </span>
                  <span className="text-[12px] text-[#86827a] tabular-nums">
                    {shelfBooks.length}{' '}
                    {shelfBooks.length === 1 ? 'book' : 'books'}
                  </span>
                </div>

                {shelfBooks.length === 0 ? (
                  <div className="px-4 py-6 text-[13px] text-[#86827a] text-center leading-relaxed">
                    Your shelf is empty. Open any book and add it here.
                  </div>
                ) : (
                  <div className="max-h-[300px] overflow-y-auto py-1.5">
                    {shelfBooks.map((book) => (
                      <div
                        key={`shelf-${book.id}`}
                        className="flex items-center gap-3 px-3.5 py-2 hover:bg-[rgba(20,20,20,0.04)] transition-colors"
                      >
                        <button
                          type="button"
                          onClick={() => openFocusBook(book.index)}
                          className="flex items-center gap-3 flex-1 min-w-0 text-left cursor-pointer"
                        >
                          <div
                            className="w-8 h-[42px] rounded-[3px] overflow-hidden shrink-0 border border-[rgba(20,20,20,0.08)]"
                            style={{ backgroundColor: book.cover }}
                          >
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img
                              src={coverUrl(book.id, 200)}
                              alt={book.title}
                              className="w-full h-full object-cover"
                              referrerPolicy="no-referrer"
                            />
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="text-[13px] font-medium text-[#141414] truncate">
                              {book.title}
                            </div>
                            <div className="text-[12px] text-[#86827a] truncate">
                              {book.author}
                            </div>
                          </div>
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setShelfIds((prev) =>
                              prev.filter((id) => id !== book.id)
                            )
                          }
                          aria-label={`Remove ${book.title} from shelf`}
                          className="p-1.5 text-[#86827a] hover:text-[#141414] cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </header>

      {/* Centre Hero Copy */}
      <section
        aria-label="Folio Room collection overview"
        className="fixed inset-0 z-20 flex items-center justify-center pointer-events-none px-5"
      >
        <div
          className="hero-copy-layer flex flex-col items-center text-center max-w-[920px]"
          style={
            layout === 'grid' && focusIdx === null
              ? { transform: 'translateY(-21vh) scale(0.56)' }
              : undefined
          }
        >
          <h1 className="font-display font-medium tracking-[-0.045em] leading-[1.02] text-[10.2vw] md:text-[clamp(40px,5.6vw,92px)] text-[#141414]">
            <span className="block overflow-hidden">
              <span className="hero-line-inner">One Shelf for</span>
            </span>
            <span className="block overflow-hidden py-[0.08em] -my-[0.08em]">
              <span className="hero-line-inner hero-line-2">
                Every{' '}
                <button
                  type="button"
                  onClick={handleShuffleRing}
                  title="Shuffle ring"
                  aria-label="Shuffle book orbit"
                  className="mini-book-wrap pointer-events-auto align-baseline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#141414]"
                >
                  <span
                    className="mini-book-3d"
                    style={{
                      transform: `rotateY(${miniFlipCount * 180}deg)`,
                    }}
                  >
                    <span
                      className="absolute inset-0 rounded-[2px_4px_4px_2px] overflow-hidden shadow-[0_6px_14px_rgba(20,20,20,0.22)]"
                      style={{
                        backgroundColor: BOOKS[miniFrontBookIdx].cover,
                        backfaceVisibility: 'hidden',
                      }}
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={coverUrl(BOOKS[miniFrontBookIdx].id, 160)}
                        alt=""
                        className="w-full h-full object-cover"
                        referrerPolicy="no-referrer"
                      />
                    </span>
                    <span
                      className="absolute inset-0 rounded-[2px_4px_4px_2px] overflow-hidden shadow-[0_6px_14px_rgba(20,20,20,0.22)]"
                      style={{
                        backgroundColor: BOOKS[miniBackBookIdx].cover,
                        backfaceVisibility: 'hidden',
                        transform: 'rotateY(180deg)',
                      }}
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={coverUrl(BOOKS[miniBackBookIdx].id, 160)}
                        alt=""
                        className="w-full h-full object-cover"
                        referrerPolicy="no-referrer"
                      />
                    </span>
                  </span>
                </button>{' '}
                Curious Mind.
              </span>
            </span>
          </h1>

          <p className="mt-4 md:mt-5 text-[14px] md:text-[16px] text-[#86827a] font-normal max-w-[440px]">
            A digital library of design books for curious creatives.
          </p>

          <div className="mt-6 md:mt-7 pointer-events-auto">
            <button
              type="button"
              onClick={() =>
                setLayout((prev) => (prev === 'orbit' ? 'grid' : 'orbit'))
              }
              className="group h-[46px] px-6 rounded-full bg-[#141414] text-[#f4f1ea] text-[14px] font-medium inline-flex items-center gap-2.5 shadow-[0_10px_24px_rgba(20,20,20,0.16)] hover:bg-[#262626] active:scale-[0.97] transition-all cursor-pointer whitespace-nowrap"
            >
              <span>
                {layout === 'grid' ? 'Back to Orbit' : 'View Collections'}
              </span>
              <ArrowRight className="w-4 h-4 transition-transform duration-200 group-hover:-rotate-45" />
            </button>
          </div>

          <div className="mt-5 flex flex-wrap items-center justify-center gap-2 pointer-events-auto">
            {CATEGORIES.map(({ label, count }) => {
              const isActive = activeCategory === label;
              return (
                <button
                  key={label}
                  type="button"
                  onClick={() => toggleCategory(label)}
                  className={`h-[32px] px-3.5 rounded-full text-[12px] font-medium inline-flex items-center gap-1.5 border transition-all cursor-pointer whitespace-nowrap ${
                    isActive
                      ? 'bg-[#141414] text-[#f4f1ea] border-[#141414]'
                      : 'bg-[rgba(251,250,246,0.72)] text-[#141414] border-[var(--line)] hover:border-[rgba(20,20,20,0.28)]'
                  }`}
                >
                  <span>{label}</span>
                  <span
                    className={`tabular-nums ${
                      isActive ? 'text-[#f4f1ea]/70' : 'text-[#86827a]'
                    }`}
                  >
                    {count}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      </section>

      {/* Bottom Corners (Hints + Orbit/Grid Segmented Switch) */}
      <footer className="corners-layer fixed bottom-0 inset-x-0 z-30 px-5 sm:px-7 pb-5 flex items-center justify-center md:justify-between pointer-events-none">
        <div className="hidden md:flex items-center text-[12px] text-[#86827a]">
          Drag to throw · Scroll to spin · Click to open
        </div>

        <div
          className="pointer-events-auto inline-flex items-center p-1 rounded-full bg-[rgba(251,250,246,0.88)] backdrop-blur-md border border-[var(--line)] shadow-[0_2px_12px_rgba(20,20,20,0.05)]"
          role="group"
          aria-label="Layout mode"
        >
          <button
            type="button"
            onClick={() => setLayout('orbit')}
            className={`h-[30px] px-3.5 rounded-full text-[12px] font-medium transition-colors cursor-pointer ${
              layout === 'orbit'
                ? 'bg-[#141414] text-[#f4f1ea]'
                : 'text-[#86827a] hover:text-[#141414]'
            }`}
          >
            Orbit
          </button>
          <button
            type="button"
            onClick={() => setLayout('grid')}
            className={`h-[30px] px-3.5 rounded-full text-[12px] font-medium transition-colors cursor-pointer ${
              layout === 'grid'
                ? 'bg-[#141414] text-[#f4f1ea]'
                : 'text-[#86827a] hover:text-[#141414]'
            }`}
          >
            Grid
          </button>
        </div>
      </footer>

      {/* Focus View Overlay (Close button, Side Panel, Prev/Next) */}
      {focusedBook && (
        <div
          className="fixed inset-0 z-40 pointer-events-none"
          aria-modal="true"
          role="dialog"
          aria-label={focusedBook.title}
        >
          {/* Round black close button at top left */}
          <button
            type="button"
            onClick={closeFocusBook}
            aria-label="Close book focus view"
            className="pointer-events-auto fixed top-5 left-5 sm:top-7 sm:left-7 w-11 h-11 rounded-full bg-[#141414] text-[#f4f1ea] flex items-center justify-center shadow-[0_10px_24px_rgba(20,20,20,0.18)] hover:scale-105 active:scale-95 transition-transform cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>

          {/* Side panel at left 57% on desktop, bottom on mobile */}
          <div
            className="pointer-events-auto fixed left-5 right-5 bottom-16 md:bottom-auto md:right-8 md:left-[57%] md:top-1/2 md:-translate-y-1/2 max-w-[480px]"
            key={focusedBook.id}
          >
            <div className="uppercase text-[11px] font-medium tracking-[0.14em] text-[#86827a] animate-[lineRise_480ms_var(--out)_both]">
              {focusedBook.category} · {focusedBook.year}
            </div>

            <h2
              className="mt-2 font-display font-semibold tracking-[-0.035em] leading-[1.02] text-[#141414] animate-[lineRise_520ms_var(--out)_both]"
              style={{
                fontSize: 'clamp(34px, 4vw, 62px)',
                animationDelay: '40ms',
              }}
            >
              {focusedBook.title}
            </h2>

            <div
              className="mt-2 text-[15px] text-[#86827a] animate-[lineRise_520ms_var(--out)_both]"
              style={{ animationDelay: '80ms' }}
            >
              by {focusedBook.author}
            </div>

            <div
              className="mt-5 py-3.5 border-y border-[var(--line)] grid grid-cols-3 gap-4 text-[13px] animate-[lineRise_520ms_var(--out)_both]"
              style={{ animationDelay: '120ms' }}
            >
              <div>
                <div className="text-[11px] uppercase tracking-[0.1em] text-[#86827a]">
                  Pages
                </div>
                <div className="mt-0.5 font-medium text-[#141414] tabular-nums">
                  {focusedBook.pages}
                </div>
              </div>
              <div>
                <div className="text-[11px] uppercase tracking-[0.1em] text-[#86827a]">
                  Edition
                </div>
                <div className="mt-0.5 font-medium text-[#141414]">
                  1st Digital
                </div>
              </div>
              <div>
                <div className="text-[11px] uppercase tracking-[0.1em] text-[#86827a]">
                  Curator score
                </div>
                <div className="mt-0.5 font-medium text-[#141414] tabular-nums">
                  {focusedBook.score} / 5.0
                </div>
              </div>
            </div>

            <p
              className="hidden md:block mt-5 text-[15px] leading-[1.6] text-[#45423d] animate-[lineRise_540ms_var(--out)_both]"
              style={{ animationDelay: '160ms' }}
            >
              {focusedBook.note}
            </p>

            <div
              className="mt-5 md:mt-6 flex flex-wrap items-center gap-3 animate-[lineRise_560ms_var(--out)_both]"
              style={{ animationDelay: '200ms' }}
            >
              <button
                type="button"
                onClick={() => setFocusOpen((o) => !o)}
                className="h-[44px] px-6 rounded-full bg-[#141414] text-[#f4f1ea] text-[13px] font-medium hover:bg-[#262626] active:scale-[0.98] transition-all cursor-pointer whitespace-nowrap"
              >
                {focusOpen ? 'Close cover' : 'Read sample'}
              </button>

              <button
                type="button"
                onClick={() => handleAddToShelf(focusedBook)}
                className={`h-[44px] px-5 rounded-full text-[13px] font-medium inline-flex items-center gap-2 border transition-all active:scale-[0.98] cursor-pointer whitespace-nowrap ${
                  isFocusedSaved
                    ? 'bg-[#1b6b3a] text-[#f4f1ea] border-[#1b6b3a]'
                    : 'bg-transparent text-[#141414] border-[rgba(20,20,20,0.22)] hover:border-[#141414]'
                }`}
              >
                {isFocusedSaved ? (
                  <>
                    <span>On your shelf</span>
                    <Check className="w-3.5 h-3.5" />
                  </>
                ) : (
                  <span>Add to shelf</span>
                )}
              </button>
            </div>
          </div>

          {/* Bottom centre ← → navigation */}
          <div className="pointer-events-auto fixed bottom-5 left-1/2 -translate-x-1/2 flex items-center gap-2">
            <button
              type="button"
              onClick={() => stepFocusBook(-1)}
              aria-label="Previous book"
              className="w-10 h-10 rounded-full bg-[rgba(251,250,246,0.9)] backdrop-blur-md border border-[var(--line)] text-[#141414] flex items-center justify-center hover:bg-[#141414] hover:text-[#f4f1ea] transition-colors cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => stepFocusBook(1)}
              aria-label="Next book"
              className="w-10 h-10 rounded-full bg-[rgba(251,250,246,0.9)] backdrop-blur-md border border-[var(--line)] text-[#141414] flex items-center justify-center hover:bg-[#141414] hover:text-[#f4f1ea] transition-colors cursor-pointer"
            >
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* Flying cover clones for Add to Shelf animation */}
      {flyingCovers.map((fc) => (
        <div
          key={fc.id}
          ref={(el) => {
            flyingElsRef.current[fc.id] = el;
          }}
          style={{
            position: 'fixed',
            left: 0,
            top: 0,
            width: `${fc.w}px`,
            height: `${fc.h}px`,
            marginLeft: `${-fc.w / 2}px`,
            marginTop: `${-fc.h / 2}px`,
            transform: `translate3d(${fc.startX}px, ${fc.startY}px, 0) rotate(0deg) scale(1)`,
            backgroundColor: fc.book.cover,
            borderRadius: '4px',
            overflow: 'hidden',
            zIndex: 90,
            pointerEvents: 'none',
            boxShadow: '0 22px 45px rgba(20,20,20,0.28)',
            willChange: 'transform, opacity',
          }}
          aria-hidden="true"
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={coverUrl(fc.book.id, 300)}
            alt=""
            className="w-full h-full object-cover"
            referrerPolicy="no-referrer"
          />
        </div>
      ))}

      {/* Hover Tooltip */}
      {tooltip.visible && focusIdx === null && (
        <div
          className="fixed z-50 pointer-events-none px-3.5 py-1.5 rounded-full bg-[#141414] text-[#f4f1ea] text-[12px] shadow-[0_8px_20px_rgba(20,20,20,0.2)] whitespace-nowrap"
          style={{
            left: `${tooltip.x + 16}px`,
            top: `${tooltip.y + 18}px`,
          }}
        >
          <span className="font-medium">{tooltip.title}</span>
          <span className="text-[#f4f1ea]/65"> · {tooltip.author}</span>
        </div>
      )}

      {/* Toast */}
      <div
        aria-live="polite"
        className={`fixed bottom-6 left-1/2 -translate-x-1/2 z-50 pointer-events-none px-4 py-2 rounded-full bg-[#141414] text-[#f4f1ea] text-[13px] font-medium shadow-[0_10px_28px_rgba(20,20,20,0.2)] transition-all duration-300 ${
          toastMsg
            ? 'opacity-100 translate-y-0'
            : 'opacity-0 translate-y-3'
        }`}
      >
        {toastMsg}
      </div>
    </main>
  );
}

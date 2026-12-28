// DARKLINK — نية تنقّل واحدة أخيرة بين التبويبات (2026-12-27)
//
// المشكلة: دوسات سريعة على 3 تبويبات كانت بتخلي البرنامج يعيد
// تقليب الدوسات لوحده بعد ما الإصبع يسيب. السبب سلسلة صدى:
// onTabPressIn بيحرّك الـ pager فورًا، وTabTrigger بينقّل المسار
// متأخرًا، وeffect المسار كان بيعتبر صدى كل دوسة قديمة تنقّلًا
// خارجيًا فيعيد setPage لها بالترتيب، وonPageSelected كان بينقّل
// المسار عند كل استقرار وسيط، وتراجع الـ 50ms بعد رفع الإصبع
// كان بيتنفّذ من غير ما يعرف إن فيه نية أحدث منه.
//
// الحل هنا منسّق نقي (بلا React Native) بيمتلك الحقيقة الوحيدة:
// - نية أخيرة واحدة بس، برقم تسلسل بيزيد مع كل نية جديدة
//   (دوسة/تراجع دوسة/سحبة/تنقّل خارجي). أي نية جديدة بتلغي
//   اللي قبلها فورًا، وهدف الملغية بيتحفظ كهدف قديم (stale).
// - وصول مسار قديم أثناء نية معلّقة، أو بعد استقرار النية
//   الأخيرة وقبل ما مسارها النهائي يتشاف، بيترمي: لا setPage
//   ولا أيقونة بتتغيّر، والمسار بيتصلّح للصفحة النهائية مرة.
// - المسار بيتزامن مرة واحدة بس عند استقرار الصفحة النهائية
//   (settle)، مش عند كل استقرار وسيط — الاستقرار الوسيط
//   بيترمي وبيتأكد بس على الهدف الأخير نفسه.
// - effect المسار الخارجي بيحرّك الـ pager بس لو مفيش نية
//   معلّقة؛ أثناء النية المعلّقة أي مسار غير الهدف صدى/قديم.
// - تراجع الـ 50ms مربوط برقم تسلسل دوسة: لو جت نية أحدث أو
//   الدوسة اكتملت، التراجع بيتلغي وما بيتنفّذش أبدًا.
// - نية بهدف معلّقة لها watchdog ‏(900ms): لو حدث الاستقرار
//   ضاع/ما جاش (الـ pager واقف أصلًا على الهدف أو حدثه اتبلع)،
//   النية بتتصفّى والصفحة المرئية فعلًا بتتزامن مسارها مرة
//   واحدة — بدل نية معلّقة للأبد بترمي أي تنقّل بعدها. وصول
//   متأخر للهدف الأصلي بعدها بيتقبل مرة واحدة وبيتزامن.
// - دوسة على هدف النية المعلّقة نفسه مش «لا شيء»: بتعيد تأكيد
//   setPage وبتجدّد الـ watchdog، ولو الصفحة المرئية هي الهدف
//   أصلًا بتتصفّى النية وبيتزامن المسار فورًا مرة واحدة.
// - الاستقرار الوسيط أثناء نية معلّقة بيترمي بس، من غير إعادة
//   setPage للهدف — الأمر اتبعت أصلًا وإعادته بتعيد تشغيل
//   الانزلاق/بتعمل اهتزاز؛ لو الـ pager وقف في النص فعلًا،
//   الـ watchdog بيصفّي النية وبيزامن المرئية.
//
// المنسّق بيرجّع أفعال (setPage/navigate/جدولة تراجع) والـ
// layout بينفّذها — كده نفس المنطق بيتختبر بمحاكاة دوسات
// سريعة ووصول مسارات متأخرة في scripts/tab-intent.test.mjs.

export type TabIntentSource =
  | 'press'
  | 'press-revert'
  | 'swipe'
  | 'external';

export type TabIntentAction =
  | { type: 'setPage'; target: number; seq: number }
  | { type: 'navigate'; target: number; seq: number }
  | { type: 'scheduleFallback'; seq: number; delayMs: number }
  | { type: 'cancelFallback' }
  | { type: 'scheduleWatchdog'; seq: number; delayMs: number }
  | { type: 'cancelWatchdog' }
  | { type: 'dropRoute'; target: number; seq: number }
  | { type: 'dropSettle'; target: number; seq: number };

export interface TabIntentSnapshot {
  hasPending: boolean;
  pendingTarget: number | null;
  pendingSource: TabIntentSource | null;
  currentPage: number;
  /** الأيقونة النشطة: هدف آخر نية، أو أقرب صفحة أثناء سحبة. */
  visualPage: number;
  staleTargets: number[];
}

/** مهلة تراجع الدوسة اللي انزلقت بره الزر قبل اكتمالها. */
export const TAB_PRESS_FALLBACK_MS = 50;

/**
 * مهلة watchdog النية المعلّقة: انزلاق الـ pager الناتيف
 * بيخلص وبيبلّغ استقراره قبل كده بكتير، فلو عدّت المهلة
 * والنية لسه معلّقة فحدث الاستقرار ضاع — النية بتتصفّى
 * والصفحة المرئية بتتزامن مرة واحدة بدل تعليق للأبد.
 * السحبة اليدوية مستثناة (هدفها null): الإصبع ممكن يمسك
 * الصفحة أطول من المهلة، واستقرارها هو مصدر الحقيقة،
 * وأي دوسة تبويب بعدها بتلغيها كنية أحدث عادي.
 */
export const TAB_INTENT_WATCHDOG_MS = 900;

interface TabIntent {
  seq: number;
  source: TabIntentSource;
  /** هدف النية، أو null أثناء سحبة لسه ما استقرتش. */
  target: number | null;
  /** صفحة الانطلاق — تراجع الدوسة غير المكتملة بيرجع لها. */
  from: number;
  pressCompleted: boolean;
}

export class TabIntentCoordinator {
  private seqCounter = 0;
  private pending: TabIntent | null = null;
  private staleTargets = new Set<number>();
  private issuedRoute: {
    target: number;
    seq: number;
    observed: boolean;
  } | null = null;
  private deferredRouteTarget: number | null = null;
  /**
   * هدف نية صفّاها الـ watchdog قبل ما الـ pager يوصلها:
   * أول استقرار متأخر عليها بيتقبل كوصول حقيقي وبيتزامن
   * مرة واحدة، بدل ما يترمي كصدى قديم ويرجع setPage
   * للصفحة اللي الـ watchdog زامنها.
   */
  private watchdogLateTarget: number | null = null;
  private commandedPage: number;
  private visualPageValue: number;
  private listeners = new Set<() => void>();
  private cachedSnapshot: TabIntentSnapshot;

  constructor(initialPage: number) {
    this.commandedPage = initialPage;
    this.visualPageValue = initialPage;
    this.cachedSnapshot = this.snapshot();
  }

  // مخزن خارجي لـ React (useSyncExternalStore): اللقطة
  // بتتغيّر بس لما الحالة تتغيّر فعلًا، وpublish بعد تنفيذ
  // الأفعال بيبلّغ المشتركين — بلا setState جوه effect.
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = (): TabIntentSnapshot => this.cachedSnapshot;

  publish(): void {
    const next = this.snapshot();
    const prev = this.cachedSnapshot;
    if (
      prev.hasPending === next.hasPending &&
      prev.pendingTarget === next.pendingTarget &&
      prev.pendingSource === next.pendingSource &&
      prev.currentPage === next.currentPage &&
      prev.visualPage === next.visualPage &&
      prev.staleTargets.length === next.staleTargets.length &&
      prev.staleTargets.every(
        (target, i) => target === next.staleTargets[i],
      )
    ) {
      return;
    }
    this.cachedSnapshot = next;
    for (const listener of this.listeners) listener();
  }

  /** الصفحة اللي الـ pager مأمور بيها حاليًا (هدف آخر نية). */
  get currentPage(): number {
    return this.commandedPage;
  }

  get hasPending(): boolean {
    return this.pending !== null;
  }

  get pendingTarget(): number | null {
    return this.pending?.target ?? null;
  }

  /**
   * الهدف اللي الأيقونة النشطة مقفولة عليه أثناء الانزلاق
   * البرمجي — أقرب صفحة عابرة ما ترجّعش الأيقونة لورا.
   * أثناء السحبة اليدوية مفيش قفل: الأيقونة بتتبع الإصبع.
   */
  get visualLockedTarget(): number | null {
    if (!this.pending || this.pending.source === 'swipe') return null;
    return this.pending.target;
  }

  snapshot(): TabIntentSnapshot {
    return {
      hasPending: this.hasPending,
      pendingTarget: this.pendingTarget,
      pendingSource: this.pending?.source ?? null,
      currentPage: this.commandedPage,
      visualPage: this.visualPageValue,
      staleTargets: [...this.staleTargets],
    };
  }

  /**
   * أقرب صفحة أثناء الحركة: الأيقونة بتتبع الإصبع أثناء
   * سحبة يدوية بس، ومقفولة على هدف الانزلاق البرمجي، وبلا
   * نية معلّقة هي الصفحة الحالية — تقرير أقرب صفحة قديم
   * متأخر ما يرجّعش الأيقونة لورا.
   */
  noteNearestPage(nearestPage: number): void {
    const locked = this.visualLockedTarget;
    if (locked !== null) {
      this.visualPageValue = locked;
    } else if (this.pending?.source === 'swipe') {
      this.visualPageValue = nearestPage;
    } else {
      this.visualPageValue = this.commandedPage;
    }
  }

  /** إعادة ضبط عند تركيب الـ pager من جديد على صفحة المسار. */
  reset(page: number): TabIntentAction[] {
    // رقم تسلسل جديد بيبطل أي تراجع مجدول من قبل التركيب
    this.seqCounter += 1;
    this.pending = null;
    this.staleTargets.clear();
    this.issuedRoute = null;
    this.deferredRouteTarget = null;
    this.watchdogLateTarget = null;
    this.commandedPage = page;
    this.visualPageValue = page;
    return [{ type: 'cancelFallback' }, { type: 'cancelWatchdog' }];
  }

  private startIntent(
    source: TabIntentSource,
    target: number | null,
    from: number,
    pressCompleted: boolean,
  ): TabIntent {
    const previous = this.pending;
    if (
      previous?.target != null &&
      target !== null &&
      previous.target !== target
    ) {
      this.staleTargets.add(previous.target);
    }
    if (
      this.issuedRoute &&
      !this.issuedRoute.observed &&
      target !== null &&
      this.issuedRoute.target !== target
    ) {
      // مسار اتبعت لهدف سابق ولسه ما اتشافش: وصوله بعد كده
      // صدى قديم، مش تنقّل خارجي
      this.staleTargets.add(this.issuedRoute.target);
    }
    // نية جديدة بتلغي سماح الوصول المتأخر لهدف watchdog قديم
    this.watchdogLateTarget = null;
    this.seqCounter += 1;
    const intent: TabIntent = {
      seq: this.seqCounter,
      source,
      target,
      from,
      pressCompleted,
    };
    this.pending = intent;
    if (target !== null) {
      this.commandedPage = target;
      // الأيقونة النشطة على الهدف من لحظة النية، مش عند
      // عبور نص الانزلاق
      this.visualPageValue = target;
    }
    return intent;
  }

  /** فعل تسليح watchdog نية بهدف — السحبة (هدف null) بلا watchdog. */
  private watchdogAction(intent: TabIntent): TabIntentAction[] {
    if (intent.target === null) return [];
    return [
      {
        type: 'scheduleWatchdog',
        seq: intent.seq,
        delayMs: TAB_INTENT_WATCHDOG_MS,
      },
    ];
  }

  /**
   * لمس زر تبويب: نية جديدة فورًا والـ pager بيتحرك من لحظة
   * اللمس. دوسة على هدف النية المعلّقة نفسه بتعيد تأكيده
   * (setPage + watchdog متجدّد، أو تصفية ومزامنة مسار فورًا
   * لو الصفحة المرئية هي الهدف أصلًا) بدل «لا شيء» — لو
   * الأمر الأول ضاع، الدوسة التانية هي اللي بتصلّح.
   * visiblePage/pathnameIndex من الـ layout (أقرب صفحة
   * مرئية وتبويب المسار الحالي، ‎-1 فوق التبويبات).
   */
  pressIn(
    index: number,
    context?: { visiblePage?: number; pathnameIndex?: number },
  ): TabIntentAction[] {
    if (this.pending?.target === index && this.pending.source !== 'swipe') {
      const seq = this.pending.seq;
      if (context?.visiblePage === index) {
        // الـ pager واقف على الهدف فعلًا وحدث الاستقرار ضاع:
        // النية بتتصفّى والمسار بيتزامن مرة واحدة دلوقتي
        this.pending = null;
        this.commandedPage = index;
        this.visualPageValue = index;
        return [
          { type: 'cancelFallback' },
          { type: 'cancelWatchdog' },
          ...this.finishSettle(index, seq, context.pathnameIndex ?? -1),
        ];
      }
      // إعادة تأكيد: نفس النية ورقمها، بس الدوسة دي بقت
      // دوسة جديدة عليها (اكتمالها/انزلاقها يتحسب من هنا)
      // والأمر بيتبعت تاني والـ watchdog بيبدأ من الصفر
      this.pending.source = 'press';
      this.pending.pressCompleted = false;
      this.visualPageValue = index;
      return [
        { type: 'cancelFallback' },
        { type: 'setPage', target: index, seq },
        {
          type: 'scheduleWatchdog',
          seq,
          delayMs: TAB_INTENT_WATCHDOG_MS,
        },
      ];
    }
    if (!this.pending && index === this.commandedPage) {
      // الصفحة الحالية نفسها: لا حركة pager، بس لو المسار
      // مش متزامن معاها (صدى/تصفية watchdog سابقة) الدوسة
      // بتصلّح المسار مرة واحدة. فوق التبويبات (‎-1) المزامنة
      // بتتأجل للرجوع بدل سحب المستخدم من الشاشة اللي فوق.
      const pathnameIndex = context?.pathnameIndex;
      if (pathnameIndex !== undefined && pathnameIndex !== index) {
        return this.finishSettle(index, this.seqCounter, pathnameIndex);
      }
      return [];
    }
    // دوسة سابقة غير مكتملة اتلغت بدوسة أحدث: تراجع الدوسة
    // الأحدث (لو انزلقت) يرجع لصفحة الانطلاق الأصلية، مش
    // لهدف دوسة ما اكتملتش أصلًا. الدوسة المكتملة هدفها
    // صفحة انطلاق شرعية للتراجع.
    const from =
      this.pending?.source === 'press' && !this.pending.pressCompleted
        ? this.pending.from
        : this.commandedPage;
    const intent = this.startIntent('press', index, from, false);
    return [
      { type: 'cancelFallback' },
      { type: 'setPage', target: index, seq: intent.seq },
      ...this.watchdogAction(intent),
    ];
  }

  /**
   * اكتمال دوسة (onPress): بيقفل باب التراجع لدوسة الهدف
   * الحالي بس. اكتمال دوسة قديمة بعد نية أحدث بيترمي، ومش
   * بيحرّك مسار — المسار بيتزامن مرة عند الاستقرار.
   */
  pressComplete(index: number): TabIntentAction[] {
    if (
      this.pending?.source === 'press' &&
      this.pending.target === index &&
      !this.pending.pressCompleted
    ) {
      this.pending.pressCompleted = true;
      return [{ type: 'cancelFallback' }];
    }
    return [];
  }

  /**
   * رفع الإصبع: onPressOut بييجي قبل onPress في نفس الرفعة،
   * فالتراجع بيتجدول بعد 50ms مربوطًا برقم تسلسل الدوسة دي
   * بالذات — اكتمالها أو أي نية أحدث بيلغيه.
   */
  pressOut(index: number): TabIntentAction[] {
    if (
      this.pending?.source === 'press' &&
      this.pending.target === index &&
      !this.pending.pressCompleted
    ) {
      return [
        {
          type: 'scheduleFallback',
          seq: this.pending.seq,
          delayMs: TAB_PRESS_FALLBACK_MS,
        },
      ];
    }
    return [];
  }

  /** تنفيذ تراجع الـ 50ms — بس لو دوسة لسه هي آخر نية. */
  fallbackFired(seq: number): TabIntentAction[] {
    if (
      !this.pending ||
      this.pending.seq !== seq ||
      this.pending.source !== 'press' ||
      this.pending.pressCompleted ||
      this.pending.target === null
    ) {
      return [];
    }
    const from = this.pending.from;
    const intent = this.startIntent(
      'press-revert',
      from,
      this.pending.target,
      true,
    );
    return [
      { type: 'setPage', target: from, seq: intent.seq },
      ...this.watchdogAction(intent),
    ];
  }

  /**
   * إصبع مسك الصفحة وسحبها: السحبة نية أحدث من أي دوسة
   * معلّقة وبتلغيها (وتراجعها)، وهدفها بيتعرف عند الاستقرار.
   */
  dragStart(): TabIntentAction[] {
    if (this.pending?.source === 'swipe') return [];
    this.startIntent('swipe', null, this.commandedPage, true);
    // السحبة بلا watchdog (الإصبع ممكن يمسك الصفحة طويلًا)
    // وبتلغي watchdog النية اللي لغتها
    return [{ type: 'cancelFallback' }, { type: 'cancelWatchdog' }];
  }

  /**
   * استقرار الـ pager على صفحة (onPageSelected أو تقرير idle).
   * pathnameIndex = تبويب المسار الحالي، أو ‎-1 لو شاشة فوق
   * التبويبات مفتوحة (المزامنة بتتأجل لرجوع المسار لتبويب،
   * بدل ما تسحب المستخدم من الشاشة اللي فوق).
   */
  settle(index: number, pathnameIndex: number): TabIntentAction[] {
    if (this.pending) {
      if (this.pending.target !== null && index !== this.pending.target) {
        // استقرار وسيط/قديم أثناء نية أحدث: بيترمي بس — لا
        // مسار بيتحرك له ولا صفحة حالية بتتكتب بيه، وبلا
        // إعادة setPage للهدف: الأمر اتبعت أصلًا وإعادته مع
        // كل استقرار وسيط بتعيد تشغيل الانزلاق من النص.
        // لو الـ pager وقف هنا فعلًا، الـ watchdog بيصفّي
        // النية وبيزامن الصفحة المرئية مرة واحدة.
        this.visualPageValue = this.pending.target;
        return [
          { type: 'dropSettle', target: index, seq: this.pending.seq },
        ];
      }
      const seq = this.pending.seq;
      this.pending = null;
      this.commandedPage = index;
      this.visualPageValue = index;
      return [
        { type: 'cancelWatchdog' },
        ...this.finishSettle(index, seq, pathnameIndex),
      ];
    }
    if (index === this.commandedPage) {
      // تقرير استقرار مكرر لنفس الصفحة النهائية: لا شيء،
      // والمسار اتزامن مرة واحدة عند أول استقرار — ووصول
      // متأخر لهدف watchdog ما عادش منتظر بعد تأكيد دي
      this.watchdogLateTarget = null;
      return [];
    }
    if (index === this.watchdogLateTarget) {
      // وصول متأخر حقيقي لهدف صفّاه الـ watchdog وزامن
      // المرئية وقتها: الـ pager وصل أخيرًا، فبيتقبل مرة
      // واحدة وبيتزامن مساره — مش صدى يترمي ويرجع setPage
      this.watchdogLateTarget = null;
      this.commandedPage = index;
      this.visualPageValue = index;
      return this.finishSettle(index, this.seqCounter, pathnameIndex);
    }
    // استقرار على صفحة غير الحالية بلا نية معلّقة: حدث قديم
    // متأخر من دوسة ملغية (السحبة الحقيقية بتبدأ بـ dragStart
    // أو بحركة أقرب صفحة فبتعمل نية سحبة قبل الاستقرار).
    // بيترمي وبيتأكد على الصفحة الحالية بدل إعادة التقليب.
    this.visualPageValue = this.commandedPage;
    return [
      { type: 'dropSettle', target: index, seq: this.seqCounter },
      { type: 'setPage', target: this.commandedPage, seq: this.seqCounter },
    ];
  }

  /**
   * انتهاء watchdog نية معلّقة: حدث الاستقرار ما جاش في
   * مهلته، فالنية بتتصفّى والصفحة المرئية فعلًا (visiblePage
   * من الـ layout) بتبقى الحقيقة ومسارها بيتزامن مرة واحدة
   * (أو بيتأجل فوق التبويبات زي الاستقرار العادي). watchdog
   * نية قديمة/مكتملة بيترمي برقم التسلسل. لو المرئية مش
   * الهدف، وصول متأخر للهدف الأصلي بيتقبل مرة في settle.
   */
  watchdogFired(
    seq: number,
    visiblePage: number,
    pathnameIndex: number,
  ): TabIntentAction[] {
    if (
      !this.pending ||
      this.pending.seq !== seq ||
      this.pending.target === null
    ) {
      return [];
    }
    const target = this.pending.target;
    const visible =
      Number.isInteger(visiblePage) && visiblePage >= 0
        ? visiblePage
        : target;
    this.pending = null;
    this.watchdogLateTarget = visible === target ? null : target;
    this.commandedPage = visible;
    this.visualPageValue = visible;
    return [
      { type: 'cancelFallback' },
      ...this.finishSettle(visible, seq, pathnameIndex),
    ];
  }

  private finishSettle(
    index: number,
    seq: number,
    pathnameIndex: number,
  ): TabIntentAction[] {
    if (pathnameIndex < 0) {
      this.deferredRouteTarget = index;
      return [];
    }
    this.deferredRouteTarget = null;
    if (pathnameIndex === index) {
      this.issuedRoute = { target: index, seq, observed: true };
      this.staleTargets.clear();
      return [];
    }
    // مزامنة المسار مرة واحدة للصفحة النهائية المستقرة
    this.issuedRoute = { target: index, seq, observed: false };
    return [{ type: 'navigate', target: index, seq }];
  }

  /**
   * وصول مسار تبويب جديد (activeTabIndex اتغيّر). أثناء نية
   * معلّقة أي مسار غير الهدف صدى قديم بيترمي، والخارجي
   * الحقيقي بيحرّك الـ pager بس بلا نية معلّقة.
   */
  routeChanged(activeIndex: number): TabIntentAction[] {
    if (activeIndex < 0) return [];
    if (this.pending) {
      if (activeIndex === this.pending.target) {
        // المسار وصل للهدف النهائي قبل الاستقرار: اتشاف،
        // والأهداف الأقدم منه عدّت أو اتدمجت في الطريق
        this.issuedRoute = {
          target: activeIndex,
          seq: this.pending.seq,
          observed: true,
        };
        this.deferredRouteTarget = null;
        this.staleTargets.clear();
        this.visualPageValue = activeIndex;
        return [];
      }
      return [
        { type: 'dropRoute', target: activeIndex, seq: this.pending.seq },
      ];
    }
    if (this.deferredRouteTarget !== null) {
      // رجوع المسار لتبويب بعد استقرار تحت شاشة فوق
      // التبويبات: المسار يتلحق بالصفحة المستقرة، مش العكس
      const target = this.deferredRouteTarget;
      this.deferredRouteTarget = null;
      this.visualPageValue = target;
      if (activeIndex === target) {
        this.issuedRoute = {
          target,
          seq: this.seqCounter,
          observed: true,
        };
        this.staleTargets.clear();
        return [];
      }
      this.issuedRoute = {
        target,
        seq: this.seqCounter,
        observed: false,
      };
      return [{ type: 'navigate', target, seq: this.seqCounter }];
    }
    if (activeIndex === this.commandedPage) {
      if (this.issuedRoute?.target === activeIndex) {
        this.issuedRoute.observed = true;
      }
      this.staleTargets.clear();
      this.visualPageValue = activeIndex;
      return [];
    }
    if (this.staleTargets.has(activeIndex)) {
      // صدى مسار هدف ملغي وصل بعد استقرار الهدف الأخير وقبل
      // ما مساره النهائي يتشاف: بيترمي، والمسار بيتصلّح
      // للصفحة النهائية مرة واحدة لكل صدى مستهلك
      this.staleTargets.delete(activeIndex);
      this.visualPageValue = this.commandedPage;
      this.issuedRoute = {
        target: this.commandedPage,
        seq: this.seqCounter,
        observed: false,
      };
      return [
        { type: 'dropRoute', target: activeIndex, seq: this.seqCounter },
        {
          type: 'navigate',
          target: this.commandedPage,
          seq: this.seqCounter,
        },
      ];
    }
    // تنقّل خارجي حقيقي بلا نية معلّقة (رابط/زر من شاشة تانية)
    const intent = this.startIntent(
      'external',
      activeIndex,
      this.commandedPage,
      true,
    );
    return [
      { type: 'cancelFallback' },
      { type: 'setPage', target: activeIndex, seq: intent.seq },
      ...this.watchdogAction(intent),
    ];
  }
}

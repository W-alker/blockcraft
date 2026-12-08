import { fromEvent, takeUntil } from "rxjs";
import { UIEventState, UIEventStateContext } from "../base";
import { EventScopeSourceType, EventSourceState, SelectEventState } from "../state";
import { isMac } from "lib0/environment";
import { isNativeInputTarget } from "../../../utils";

export class SelectionControl {
  constructor(private _dispatcher: BlockCraft.EventDispatcher) {
  }

  private _isSelecting = false;
  private _shiftKeyPressing = false;
  private _mouseDown = false;
  private _lastSelectionString = ''; // 用于检测选区变化
  private _selectionChangeDebounceTimer: any = null;
  private _multiClickEndTimer: any = null;
  private _keyboardSelectionEndCleanup: (() => void) | null = null;
  private _finishSelectionListenerCleanups: Array<() => void> = [];

  get isSelecting() {
    return this._isSelecting;
  }

  get shiftKeyPressing() {
    return this._shiftKeyPressing;
  }

  private get _ownerDocument(): Document {
    return this._dispatcher.rootElement.ownerDocument
  }

  private get _ownerWindow(): EventTarget {
    return this._ownerDocument.defaultView ?? this._ownerDocument
  }

  private _finishSelection = (e: Event) => {
    this._mouseDown = false;
    if (!this._isSelecting) return;
    this._isSelecting = false;
    this._dispatcher.run('selectEnd', this._buildContext(e))
  }

  /**
   * 触发 selectStart 事件
   * 覆盖场景：鼠标拖拽、双击、三击、触摸操作
   */
  onSelectstart = (e: Event) => {
    this._isSelecting = true;
    this._dispatcher.run('selectStart', this._buildContext(e))

    // 键盘多选（Shift + 方向键）
    if (this._shiftKeyPressing) {
      // Shift键盘选择通过 keyup 或 selectionchange 结束
      this._setupKeyboardSelectionEnd();
    }
    // 鼠标/触摸或外部拖入选择（非 Shift 键盘选择时也必须挂载结束监听，防止 _isSelecting 泄漏）
    else {
      this._clearFinishSelectionListeners()

      // 监听拖拽开始（可能转为拖放操作）
      this._listenOnceForFinish(this._dispatcher.rootElement, 'dragstart')

      // Safari may miss pointer events during native text selection, so also
      // listen to legacy mouse/touch releases to guarantee selectEnd.
      this._listenOnceForFinish(this._ownerWindow, 'pointerup')
      this._listenOnceForFinish(this._ownerWindow, 'pointercancel')
      this._listenOnceForFinish(this._ownerWindow, 'mouseup')
      this._listenOnceForFinish(this._ownerWindow, 'touchend')
      this._listenOnceForFinish(this._ownerWindow, 'touchcancel')
      this._listenOnceForFinish(this._ownerWindow, 'blur', false)
      this._listenOnceForFinish(this._ownerDocument, 'visibilitychange')
      this._listenForReleasedPointerMove()
    }
  }

  private _listenForReleasedPointerMove() {
    const ownerWindow = this._ownerWindow
    const finishIfButtonsReleased = (e: Event, requireMousePointerType: boolean) => {
      if (requireMousePointerType && (e as PointerEvent).pointerType !== 'mouse') return
      const buttons = (e as MouseEvent).buttons
      if (typeof buttons !== 'number' || buttons !== 0) return
      this._clearFinishSelectionListeners()
      this._finishSelection(e)
    }
    const onPointerMove: EventListener = e => finishIfButtonsReleased(e, true)
    const onMouseMove: EventListener = e => finishIfButtonsReleased(e, false)
    ownerWindow.addEventListener('pointermove', onPointerMove, {capture: true, passive: true})
    ownerWindow.addEventListener('mousemove', onMouseMove, {capture: true, passive: true})
    this._finishSelectionListenerCleanups.push(() => {
      ownerWindow.removeEventListener('pointermove', onPointerMove, true)
      ownerWindow.removeEventListener('mousemove', onMouseMove, true)
    })
  }

  private _listenOnceForFinish(target: EventTarget, eventName: string, capture = true) {
    const listener = (e: Event) => {
      if (eventName === 'visibilitychange' && this._ownerDocument.visibilityState !== 'hidden') {
        return
      }
      this._clearFinishSelectionListeners()
      this._finishSelection(e)
    }
    target.addEventListener(eventName, listener, {once: eventName !== 'visibilitychange', capture})
    this._finishSelectionListenerCleanups.push(() => {
      target.removeEventListener(eventName, listener, capture)
    })
  }

  private _clearFinishSelectionListeners() {
    this._finishSelectionListenerCleanups.forEach(cleanup => cleanup())
    this._finishSelectionListenerCleanups = []
  }

  private _clearKeyboardSelectionEndListener() {
    this._keyboardSelectionEndCleanup?.()
    this._keyboardSelectionEndCleanup = null
  }

  /**
   * 为键盘选择设置结束监听
   */
  private _setupKeyboardSelectionEnd() {
    this._clearKeyboardSelectionEndListener()

    // Shift 键释放时结束选择
    const keyupHandler: EventListener = event => {
      const e = event as KeyboardEvent
      this._keyboardSelectionEndCleanup = null
      if (!e.shiftKey && this._isSelecting) {
        this._isSelecting = false;
        this._dispatcher.run('selectEnd', this._buildContext(e));
      }
    };
    this._ownerWindow.addEventListener('keyup', keyupHandler, { once: true, capture: true });
    this._keyboardSelectionEndCleanup = () => {
      this._ownerWindow.removeEventListener('keyup', keyupHandler, true)
    }
  }

  /**
   * 处理双击/三击选择结束
   */
  private _handleMultiClickEnd = (e: MouseEvent) => {
    if (this._isSelecting) {
      // 双击/三击后立即标记选择结束
      clearTimeout(this._multiClickEndTimer)
      this._multiClickEndTimer = setTimeout(() => {
        this._multiClickEndTimer = null
        if (this._isSelecting) {
          this._isSelecting = false;
          this._dispatcher.run('selectEnd', this._buildContext(e));
        }
      }, 0);
    }
  }

  /**
   * 通过 selectionchange 检测程序化选择
   */
  private _handleSelectionChange = () => {
    const selection = this._ownerDocument.getSelection();
    if (!selection || selection.rangeCount === 0) {
      // 选区清空
      if (this._lastSelectionString) {
        this._lastSelectionString = '';
        if (this._isSelecting) {
          this._isSelecting = false;
          this._dispatcher.run('selectEnd', this._buildContext(new Event('selectionchange')));
        }
      }
      return;
    }

    const currentString = selection.toString();

    // 检测到选区从空变为非空（程序化选择开始）
    if (!this._lastSelectionString && currentString && !this._isSelecting) {
      // 不在用户主动选择中，可能是程序化选择
      if (!this._mouseDown && !this._shiftKeyPressing) {
        this._isSelecting = true;
        this._dispatcher.run('selectStart', this._buildContext(new Event('selectionchange')));

        // 设置延迟触发 selectEnd（处理快速的程序化选择）
        clearTimeout(this._selectionChangeDebounceTimer);
        this._selectionChangeDebounceTimer = setTimeout(() => {
          if (this._isSelecting) {
            this._isSelecting = false;
            this._dispatcher.run('selectEnd', this._buildContext(new Event('selectionchange')));
          }
        }, 100);
      }
    }
    // 检测选区从非空变为空或改变
    else if (this._lastSelectionString !== currentString) {
      // 如果正在通过 selectionchange 追踪，重置定时器
      if (!this._mouseDown && !this._shiftKeyPressing && this._isSelecting) {
        clearTimeout(this._selectionChangeDebounceTimer);
        this._selectionChangeDebounceTimer = setTimeout(() => {
          if (this._isSelecting) {
            this._isSelecting = false;
            this._dispatcher.run('selectEnd', this._buildContext(new Event('selectionchange')));
          }
        }, 100);
      }
    }

    this._lastSelectionString = currentString;
  }

  private _buildContext = (event: Event) => {
    return UIEventStateContext.from(
      new UIEventState(event),
      new EventSourceState({
        event,
        sourceType: this._isSelecting ? EventScopeSourceType.Target : EventScopeSourceType.Selection
      }),
      new SelectEventState({
        event,
        trigger: this._mouseDown ? 'mouse' : 'keyboard',
        state: this._isSelecting ? 'start' : 'end'
      })
    )
  }

  listen(root: BlockCraft.IBlockComponents['root']) {
    const ownerWindow = root.hostElement.ownerDocument.defaultView ?? root.hostElement.ownerDocument

    // 1. 监听原生 selectstart 事件（鼠标拖拽、双击、三击）
    fromEvent<MouseEvent>(root.hostElement, 'selectstart').pipe(takeUntil(root.onDestroy$)).subscribe(e => {
      if (isNativeInputTarget(e.target)) return
      this.onSelectstart(e)
    });

    // 2. 监听键盘事件
    fromEvent<KeyboardEvent>(ownerWindow, 'keydown', { capture: true }).pipe(takeUntil(root.onDestroy$)).subscribe(evt => {
      if (isNativeInputTarget(evt.target)) return
      // 追踪 Shift 键状态
      if (evt.shiftKey) {
        this._shiftKeyPressing = true;
      }

      // Ctrl/Cmd + A 全选
      if (evt.key === 'a' && (isMac ? evt.metaKey : evt.ctrlKey)) {
        this._dispatcher.doc.selection.afterNextChange(sel => {
          if (sel && !sel.collapsed) {
            this._dispatcher.run('selectEnd', this._buildContext(evt))
          }
        })
      }
    })

    // 3. 键盘释放事件
    fromEvent<KeyboardEvent>(ownerWindow, 'keyup', { capture: true }).pipe(takeUntil(root.onDestroy$)).subscribe(evt => {
      if (!evt.shiftKey) {
        this._shiftKeyPressing = false;
      }
      if (isNativeInputTarget(evt.target)) return
      if (!evt.shiftKey) {
        // Shift 键释放时，如果有选区则触发 selectEnd
        if (this._isSelecting || !this._dispatcher.doc.selection.value?.collapsed) {
          this._isSelecting = false;
          this._dispatcher.run('selectEnd', this._buildContext(evt))
        }
      }
    })

    // 4. 监听鼠标按下（支持所有指针类型：鼠标、触摸板、触屏）
    fromEvent<PointerEvent>(root.hostElement, 'pointerdown', { capture: true }).pipe(takeUntil(root.onDestroy$)).subscribe(evt => {
      if (isNativeInputTarget(evt.target)) return
      this._mouseDown = true;
    })
    fromEvent<MouseEvent>(root.hostElement, 'mousedown', { capture: true }).pipe(takeUntil(root.onDestroy$)).subscribe(evt => {
      if (isNativeInputTarget(evt.target)) return
      this._mouseDown = true;
    })

    // 5. 监听鼠标释放（重置状态）
    const resetMouseDown = () => {
      this._mouseDown = false;
    }
    fromEvent<PointerEvent>(ownerWindow, 'pointerup', { capture: true }).pipe(takeUntil(root.onDestroy$)).subscribe(resetMouseDown)
    fromEvent<PointerEvent>(ownerWindow, 'pointercancel', { capture: true }).pipe(takeUntil(root.onDestroy$)).subscribe(resetMouseDown)
    fromEvent<MouseEvent>(ownerWindow, 'mouseup', { capture: true }).pipe(takeUntil(root.onDestroy$)).subscribe(resetMouseDown)
    fromEvent<TouchEvent>(ownerWindow, 'touchend', { capture: true }).pipe(takeUntil(root.onDestroy$)).subscribe(resetMouseDown)
    fromEvent<TouchEvent>(ownerWindow, 'touchcancel', { capture: true }).pipe(takeUntil(root.onDestroy$)).subscribe(resetMouseDown)
    // Do NOT use capture: true on window blur — non-bubbling child element blur
    // events (e.g. a toolbar button losing focus on mousedown inside the editor)
    // are dispatched to window during capture and would clear _mouseDown mid-press.
    fromEvent(ownerWindow, 'blur').pipe(takeUntil(root.onDestroy$)).subscribe(resetMouseDown)
    fromEvent(root.hostElement.ownerDocument, 'visibilitychange').pipe(takeUntil(root.onDestroy$)).subscribe(() => {
      if (root.hostElement.ownerDocument.visibilityState === 'hidden') {
        this._mouseDown = false;
      }
    })

    // 6. 监听双击事件（双击选中单词）
    fromEvent<MouseEvent>(root.hostElement, 'dblclick').pipe(takeUntil(root.onDestroy$)).subscribe(e => {
      if (isNativeInputTarget(e.target)) return
      this._handleMultiClickEnd(e);
    });
  }

  /**
   * 清理资源
   */
  dispose() {
    this._isSelecting = false;
    this._mouseDown = false;
    clearTimeout(this._selectionChangeDebounceTimer);
    this._selectionChangeDebounceTimer = null;
    clearTimeout(this._multiClickEndTimer);
    this._multiClickEndTimer = null;
    this._clearKeyboardSelectionEndListener();
    this._clearFinishSelectionListeners();
  }
}

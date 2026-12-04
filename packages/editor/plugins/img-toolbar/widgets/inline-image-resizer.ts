import {
  AfterViewInit,
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  EventEmitter,
  Input,
  OnDestroy,
  Output,
} from '@angular/core';
import type {InlineImageResizeSide} from '../inline-image-resize';

export interface InlineImageResizeHandleEvent {
  event: PointerEvent;
  side: InlineImageResizeSide;
}

@Component({
  selector: 'inline-image-resizer',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    'contenteditable': 'false',
    'data-bc-inline-image-resizer': '',
  },
  template: `
    <div class="inline-image-resizer__bar inline-image-resizer__bar--left"
         contenteditable="false"
         (click)="$event.stopPropagation()"
         (pointerdown)="onPointerDown($event, 'left')">
      <div class="inline-image-resizer__bar-inner"></div>
    </div>
    <div class="inline-image-resizer__bar inline-image-resizer__bar--right"
         contenteditable="false"
         (click)="$event.stopPropagation()"
         (pointerdown)="onPointerDown($event, 'right')">
      <div class="inline-image-resizer__bar-inner"></div>
    </div>
  `,
  styles: [`
    :host {
      display: block;
      position: absolute;
      inset: 0;
      pointer-events: none;
    }

    .inline-image-resizer__bar {
      position: absolute;
      top: 0;
      width: 20px;
      height: 100%;
      box-sizing: border-box;
      padding: 0 2px;
      display: flex;
      align-items: center;
      justify-content: center;
      pointer-events: auto;
      cursor: col-resize;
      touch-action: none;
      z-index: 10;
      opacity: 0;
      transition: opacity 0.2s ease;
    }

    :host(.visible) > .inline-image-resizer__bar {
      opacity: 1;
    }

    .inline-image-resizer__bar--left {
      left: 0;
      justify-content: flex-start;
    }

    .inline-image-resizer__bar--right {
      right: 0;
      justify-content: flex-end;
    }

    .inline-image-resizer__bar-inner {
      width: 4px;
      height: 28px;
      max-height: 40%;
      border-radius: 2px;
      background: var(--bc-active-color);
      opacity: 0.8;
      transition: opacity 0.15s ease;
    }

    .inline-image-resizer__bar:hover .inline-image-resizer__bar-inner,
    .inline-image-resizer__bar:active .inline-image-resizer__bar-inner {
      opacity: 1;
    }

    @media (prefers-reduced-motion: reduce) {
      .inline-image-resizer__bar,
      .inline-image-resizer__bar-inner {
        transition: none;
      }
    }
  `],
})
export class InlineImageResizerComponent implements AfterViewInit, OnDestroy {
  @Input({required: true})
  container!: HTMLElement;

  @Output()
  handlePointerDown = new EventEmitter<InlineImageResizeHandleEvent>();

  private _hoverTarget?: HTMLElement;
  private _hoverEnter?: () => void;
  private _hoverLeave?: () => void;

  constructor(private readonly _host: ElementRef<HTMLElement>) {}

  ngAfterViewInit(): void {
    const host = this._host.nativeElement;
    this._hoverTarget = this.container.parentElement ?? this.container;
    this._hoverEnter = () => host.classList.add('visible');
    this._hoverLeave = () => host.classList.remove('visible');
    this._hoverTarget.addEventListener('mouseenter', this._hoverEnter);
    this._hoverTarget.addEventListener('mouseleave', this._hoverLeave);
    if (this._hoverTarget.matches(':hover')) this._hoverEnter();
  }

  ngOnDestroy(): void {
    if (this._hoverEnter) {
      this._hoverTarget?.removeEventListener('mouseenter', this._hoverEnter);
    }
    if (this._hoverLeave) {
      this._hoverTarget?.removeEventListener('mouseleave', this._hoverLeave);
    }
  }

  onPointerDown(event: PointerEvent, side: InlineImageResizeSide): void {
    if (event.isPrimary === false || event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    this.handlePointerDown.emit({event, side});
  }
}

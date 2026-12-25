import {FloatingToolbarComponent, FloatingToolbarState} from '../../components/floating-toolbar';
import { outputFromObservable } from '@angular/core/rxjs-interop';
import {ObjectAnimationSettingsComponent} from '../object-animation/settings.component';
import {
  ChangeDetectionStrategy,
  ChangeDetectorRef,
  Component,
  Input,
  signal,
  inject,
  output,
  input
} from "@angular/core";
import { FormsModule } from "@angular/forms";
import { CsButtonComponent } from "@cses/ui/button";
import { CsColorPickerComponent } from "@cses/ui/color-picker";
import { CsInputDirective } from "@cses/ui/input";
import { CsInputNumberComponent } from "@cses/ui/input-number";
import { CsSegmentedComponent, type CsSegmentedOptions } from "@cses/ui/segmented";
import { CsOptionComponent, CsSelectComponent } from "@cses/ui/select";
import { CsSliderComponent, type CsSliderValue } from "@cses/ui/slider";
import { CsSwitchComponent } from "@cses/ui/switch";
import { CsTooltipDirective } from "@cses/ui/tooltip";
import type {
  BlockObjectFormatSelectionState,
  BlockObjectLayout,
  ObjectLineArrow,
  ObjectLineCap,
  ObjectFormatPatch,
  ObjectLineDash,
  ObjectLineJoin,
  ObjectEffects,
  ObjectPaint,
  ObjectPictureFit,
  ObjectTextDirection,
  ObjectTextHorizontalAlign,
  ObjectTextStyle,
  ObjectTextTransform,
  ObjectTextVerticalAlign,
} from "../../framework";
import {
  BLOCK_OBJECT_LAYOUT_OPTIONS,
  BLOCK_OBJECT_PLANE_ALIGNMENT_OPTIONS,
  createObjectPaint,
  TYPOGRAPHY_FONT_FAMILIES,
} from "../../framework";
import { getShapeDefinition, type ShapeKind } from "../../blocks/shape-block";
import { WORD_ART_FONT_OPTIONS } from "../../blocks/word-art-block";
import { ShapeFillPanelComponent } from "../shape-toolbar/shape-fill-panel.component";
import { ObjectFormatNumberPipe } from "./object-format-number.pipe";
import { quantizeObjectFormatNumber } from "../../framework/block-std/block/object-format/object-format-number";
import { normalizeObjectEffects, storeObjectEffects } from "../../framework";
import {OBJECT_FORMAT_POPUP_STYLES, ObjectFormatPopupState} from "./object-format-popup";

export type ObjectFormatPanel = "layout" | "shape" | "text" | "animation";

type ObjectFormatSection =
  | "shape-type"
  | "shape-fill"
  | "shape-outline"
  | "shape-effects"
  | "text-frame"
  | "text-typography"
  | "text-effects";

type ObjectFormatSliderKey =
  | "shape-fill-position-x"
  | "shape-fill-position-y"
  | "shape-fill-opacity"
  | "shape-outline-opacity"
  | "text-fill-opacity";

const OBJECT_TEXT_FONT_OPTIONS = [
  ...TYPOGRAPHY_FONT_FAMILIES.map((font) => ({
    id: font.id,
    label: font.label,
    css: font.css,
    value: font.id,
  })),
  ...WORD_ART_FONT_OPTIONS.filter(
    (font) => !TYPOGRAPHY_FONT_FAMILIES.some((item) => item.id === font.id),
  ).map((font) => ({
    id: font.id,
    label: font.label,
    css: font.stack,
    value: font.id,
  })),
] as const;

function resolveObjectTextFontValue(value: string): string {
  return (
    OBJECT_TEXT_FONT_OPTIONS.find(
      (font) => font.id === value || font.css === value,
    )?.value ?? value
  );
}

export type ObjectFormatToolbarAction =
  | { name: "patch"; patch: ObjectFormatPatch; textColor?: string; textFill?: ObjectPaint; textFillOpacity?: number }
  | { name: "preview"; patch: ObjectFormatPatch }
  | { name: "restore-preview" }
  | { name: "upload-picture" }
  | { name: "layout"; value: string }
  | { name: "delete" };

@Component({
  selector: "bc-object-format-toolbar",
  imports: [
    FloatingToolbarComponent,
    FormsModule,
    CsButtonComponent,
    CsColorPickerComponent,
    CsInputDirective,
    CsInputNumberComponent,
    CsOptionComponent,
    CsSelectComponent,
    CsSegmentedComponent,
    CsSliderComponent,
    CsSwitchComponent,
    CsTooltipDirective,
    ShapeFillPanelComponent,
    ObjectFormatNumberPipe,
    ObjectAnimationSettingsComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <bc-floating-toolbar [state]="toolbarState()" [side]="side()" [constrainHeight]="true" (collapsedChange)="$event ? close() : popup.panelChange.emit()">
    @if (!toolbarState().collapsed()) {
    <div
      class="object-format"
      [class.object-format--left]="side() === 'left'"
      contenteditable="false"
      data-bc-object-format-toolbar
    >
      <nav class="object-format__rail" aria-label="对象快捷工具">
        @for (item of panels; track item.value) {
          @if (isPanelVisible(item.value)) {
            <button
              cs-button
              csType="text"
              csSize="sm"
              type="button"
              [class.active]="activePanel === item.value"
              [attr.aria-expanded]="activePanel === item.value"
              [attr.aria-label]="item.label"
              [csTooltip]="item.label"
              [csTooltipDisabled]="!!activePanel"
              csTooltipPlacement="left"
              (click)="open(item.value)"
            >
              <i [class]="'bc_icon ' + item.icon" aria-hidden="true"></i>
            </button>
          }
        }
        @if (supportsContentAutoFit) {
          <button
            cs-button
            csType="text"
            csSize="sm"
            type="button"
            [attr.aria-label]="textFrame.autoFit === 'resize-shape' ? '切换为固定尺寸' : '恢复内容自适应'"
            [csTooltip]="textFrame.autoFit === 'resize-shape' ? '内容自适应，点击切换为固定尺寸' : '固定尺寸，点击恢复内容自适应'"
            csTooltipPlacement="left"
            (mousedown)="$event.preventDefault()"
            (click)="autoFitChangeValue(textFrame.autoFit === 'resize-shape' ? 'none' : 'resize-shape')"
          >
            <i class="bc_icon" [class.bc_size-auto]="textFrame.autoFit === 'resize-shape'"
               [class.bc_size-fixed]="textFrame.autoFit === 'none'" aria-hidden="true"></i>
          </button>
        }
        <span class="object-format__rail-divider"></span>
        <button
          cs-button
          csType="text"
          csSize="sm"
          [csDanger]="true"
          type="button"
          csTooltip="删除对象"
          csTooltipPlacement="left"
          aria-label="删除对象"
          (click)="action.emit({ name: 'delete' })"
        >
          <i class="bc_icon bc_shanchu" aria-hidden="true"></i>
        </button>
      </nav>

      @if (activePanel; as panel) {
        <aside
          class="object-format__panel"
          [class.object-layout-panel]="panel === 'layout'"
          aria-label="设置对象格式"
        >
          @if (state.readonlyCount) {
            <div class="object-format__notice">
              {{ state.readonlyCount }} 个锁定对象会被跳过
            </div>
          }
          <div
            class="object-format__scroll"
            [class.object-format__scroll--layout]="panel === 'layout'"
          >
            @if (panel === "animation" && doc) {
              <bc-object-animation-settings [doc]="doc" [blockIds]="state.blockIds" [embedded]="true" (dismiss)="dismissAnimation($event)"/>
            }
            @if (panel === "layout") {
              @if (layoutOptions.length) {
              <section aria-label="布局与排列">
                <div class="object-layout-list">
                  @for (item of layoutOptions; track item.value) {
                    <button
                      cs-button
                      csType="text"
                      csSize="sm"
                      type="button"
                      class="object-layout-option"
                      [class.active]="isLayoutActive(item.value)"
                      [attr.aria-pressed]="isLayoutActive(item.value)"
                      [attr.aria-label]="item.label"
                      (click)="layout(item.action)"
                    >
                      <i
                        [class]="'bc_icon ' + item.icon"
                        aria-hidden="true"
                      ></i>
                      <span>{{ item.label }}</span>
                      @if (isLayoutActive(item.value)) {<i class="bc_icon bc_xuanzhong object-layout-option__check" aria-hidden="true"></i>}
                    </button>
                  }
                </div>
              </section>
              }
              @if (showsAbsoluteLayoutTools) {
                <section aria-label="页面对齐">
                  <div
                    class="object-layout-tools object-layout-segmented"
                  >
                    @for (item of planeAlignOptions; track item.value) {
                      <button
                        cs-button
                        csType="text"
                        csSize="sm"
                        type="button"
                        class="object-layout-action"
                        [attr.aria-label]="item.label"
                        [csTooltip]="item.label"
                        (click)="layout(item.action)"
                      >
                        <i
                          [class]="'bc_icon ' + item.icon"
                          aria-hidden="true"
                        ></i>
                        <span>{{ item.label }}</span>
                      </button>
                    }
                  </div>
                </section>
              }
              @if (
                showsAbsoluteLayoutTools &&
                (isMultiSelection || isGroupSelection)
              ) {
                <section
                  data-object-format-section="multi-object"
                  aria-label="对象与排列"
                >
                  <div
                    class="object-layout-tools"
                  >
                    @for (item of objectActions; track item.action) {
                      @if (isObjectActionVisible(item.action)) {
                        <button
                          cs-button
                          csType="text"
                          csSize="sm"
                          type="button"
                          class="object-layout-action"
                          [attr.aria-label]="item.label"
                          (click)="layout(item.action)"
                        >
                          <i
                            [class]="'bc_icon ' + item.icon"
                            aria-hidden="true"
                          ></i>
                          <span>{{ item.label }}</span>
                        </button>
                      }
                    }
                  </div>
                </section>
              }
              @if (showsAbsoluteLayoutTools) {
                <section
                  data-object-format-section="hierarchy"
                  aria-label="层级"
                >
                  <div
                    class="object-layout-tools"
                  >
                    <button
                      cs-button
                      csType="text"
                      csSize="sm"
                      type="button"
                      class="object-layout-action"
                      aria-label="上移一层"
                      (click)="layout('forward')"
                    >
                      <i class="bc_icon bc_cengji-shangyi"></i>
                      <span>上移一层</span>
                    </button>
                    <button
                      cs-button
                      csType="text"
                      csSize="sm"
                      type="button"
                      class="object-layout-action"
                      aria-label="下移一层"
                      (click)="layout('backward')"
                    >
                      <i class="bc_icon bc_cengji-xiayi"></i>
                      <span>下移一层</span>
                    </button>
                  </div>
                </section>
              }
            }

            @if (panel === "shape" && state.features.shape) {
              <cs-segmented
                class="object-format__tabs"
                csSize="small"
                [csBlock]="true"
                [csOptions]="shapeTabOptions"
                [ngModel]="selectedShapeSection"
                (ngModelChange)="selectShapeSection($event)"
                csAriaLabel="形状格式分类"
              />
              @if (canChangeShapeType) {
                <section
                  class="object-format__tab-section"
                  data-object-format-section="shape-type"
                  [hidden]="selectedShapeSection !== 'shape-type'"
                >
                  <button
                    cs-button
                    csType="text"
                    csSize="sm"
                    type="button"
                    class="object-format__section-toggle"
                    [attr.aria-expanded]="isSectionOpen('shape-type')"
                    (click)="toggleSection('shape-type')"
                  >
                    <span class="object-format__section-heading">更改形状</span>
                    <i class="bc_icon bc_xiajaintou" aria-hidden="true"></i>
                  </button>
                  @if (isSectionOpen("shape-type")) {
                    <div class="object-format__section-body">
                      <label
                        >形状
                        <cs-select
                          csSize="sm"
                          csVariant="outlined"
                          [csValue]="stringValue('shapeType') || null"
                          [csPlaceholder]="
                            state.values.shapeType.mixed ? '多种形状' : '选择形状'
                          "
                          [csShowSearch]="true"
                          [csVirtualScroll]="true"
                          (csValueChange)="shapeTypeChangeValue($event)"
                        >
                          @for (shapeType of state.shapeTypes; track shapeType) {
                            <cs-option
                              [csValue]="shapeType"
                              [csLabel]="shapeLabel(shapeType)"
                            />
                          }
                        </cs-select>
                      </label>
                    </div>
                  }
                </section>
              }
              <section
                class="object-format__tab-section"
                data-object-format-section="shape-fill"
                [hidden]="selectedShapeSection !== 'shape-fill'"
              >
                <div class="object-format__section-title">
                  <button
                    cs-button
                    csType="text"
                    csSize="sm"
                    type="button"
                    class="object-format__section-toggle"
                    [attr.aria-expanded]="isSectionOpen('shape-fill')"
                    (click)="toggleSection('shape-fill')"
                  >
                    <span class="object-format__section-heading">填充</span>
                    <i class="bc_icon bc_xiajaintou" aria-hidden="true"></i>
                  </button>
                </div>
                @if (isSectionOpen("shape-fill")) {
                  <div class="object-format__section-body">
                    <bc-shape-fill-panel
                      [paint]="shapeFill"
                      [pictureEnabled]="state.features.pictureFill"
                      (paintChange)="paintChangeValue('shape', $event)"
                    />
                    @if (shapeFill.type === "picture") {
                      <label
                        >图片 URL
                        <input
                          cs-input
                          csSize="sm"
                          type="url"
                          [value]="pictureSourceValue(shapeFill)"
                          placeholder="https://…"
                          (change)="pictureUrlChange($event)"
                        />
                      </label>
                      <button
                        cs-button
                        csType="text"
                        csSize="sm"
                        type="button"
                        (click)="
                          action.emit({
                            name: 'upload-picture',
                          })
                        "
                      >
                        {{
                          hasUserPicture(shapeFill) ? "替换图片" : "上传图片"
                        }}
                      </button>
                      @if (hasUserPicture(shapeFill)) {
                        <div
                          class="object-format__picture-config"
                          data-object-format-picture-config="shape"
                        >
                          <label
                            >适应
                            <cs-select
                              csSize="sm"
                              csVariant="outlined"
                              [csValue]="shapeFill.fit"
                              (csValueChange)="
                                pictureFitChangeValue($event)
                              "
                            >
                              @for (fit of pictureFits; track fit.value) {
                                <cs-option
                                  [csValue]="fit.value"
                                  [csLabel]="fit.label"
                                />
                              }
                            </cs-select>
                          </label>
                          <label
                            >水平位置
                            <cs-slider
                              [csMin]="0"
                              [csMax]="100"
                              [csStep]="1"
                              csAriaLabel="图片水平位置"
                              [csValue]="shapeFill.positionX"
                              (pointerup)="
                                commitSlider('shape-fill-position-x')
                              "
                              (keyup)="commitSlider('shape-fill-position-x')"
                              (focusout)="commitSlider('shape-fill-position-x')"
                              (csValueChange)="
                                picturePositionValue(
                                  'positionX',
                                  $event
                                )
                              "
                          /></label>
                          <label
                            >垂直位置
                            <cs-slider
                              [csMin]="0"
                              [csMax]="100"
                              [csStep]="1"
                              csAriaLabel="图片垂直位置"
                              [csValue]="shapeFill.positionY"
                              (pointerup)="
                                commitSlider('shape-fill-position-y')
                              "
                              (keyup)="commitSlider('shape-fill-position-y')"
                              (focusout)="commitSlider('shape-fill-position-y')"
                              (csValueChange)="
                                picturePositionValue(
                                  'positionY',
                                  $event
                                )
                              "
                          /></label>
                        </div>
                      }
                    }
                    @if (showsPaintOpacity(shapeFill)) {
                      <label class="object-format__slider-row"
                        >不透明度
                        <cs-slider
                          [csMin]="0"
                          [csMax]="100"
                          [csStep]="1"
                          csAriaLabel="形状填充不透明度"
                          [csValue]="paintOpacity(shapeFill) * 100"
                          (pointerup)="commitSlider('shape-fill-opacity')"
                          (keyup)="commitSlider('shape-fill-opacity')"
                          (focusout)="commitSlider('shape-fill-opacity')"
                          (csValueChange)="fillOpacityValue($event)"
                        />
                        <output>{{ percent(paintOpacity(shapeFill)) }}</output>
                      </label>
                    }
                  </div>
                }
              </section>
              <section
                class="object-format__tab-section"
                data-object-format-section="shape-outline"
                [hidden]="selectedShapeSection !== 'shape-outline'"
              >
                <div class="object-format__section-title">
                  <button
                    cs-button
                    csType="text"
                    csSize="sm"
                    type="button"
                    class="object-format__section-toggle"
                    [attr.aria-expanded]="isSectionOpen('shape-outline')"
                    (click)="toggleSection('shape-outline')"
                  >
                    <span class="object-format__section-heading">轮廓</span>
                    <i class="bc_icon bc_xiajaintou" aria-hidden="true"></i>
                  </button>
                </div>
                @if (isSectionOpen("shape-outline")) {
                  <div class="object-format__section-body">
                    <label class="object-format__switch-row"
                      >显示轮廓
                      <cs-switch
                        csSize="sm"
                        [csChecked]="shapeOutline.type === 'line'"
                        (csCheckedChange)="outlineEnabledChangeValue($event)"
                      />
                    </label>
                    @if (shapeOutline.type === "line") {
                      <div class="object-format__color-row">
                        <span>颜色</span>
                        <cs-color-picker
                          csMode="palette"
                          csSize="sm"
                          [csValue]="shapeOutline.color"
                          [csShowText]="true"
                          [csShowAlpha]="false"
                          [csAllowClear]="false"
                          (csChangeComplete)="
                            outlineColorChangeValue($event.value)
                          "
                      /></div>
                      <label
                        >宽度
                        <cs-input-number
                          csSize="sm"
                          [csMin]="0"
                          [csMax]="100"
                          [csStep]="0.25"
                          [csPrecision]="2"
                          [csValue]="shapeOutline.width | objectFormatNumber: 0.25"
                          [csParser]="parseOutlineWidth"
                          (csValueChange)="
                            outlineNumberChangeValue('width', $event)
                          "
                      /></label>
                      <label
                        >不透明度
                        <cs-slider
                          [csMin]="0"
                          [csMax]="100"
                          [csStep]="1"
                          csAriaLabel="形状轮廓不透明度"
                          [csValue]="shapeOutline.opacity * 100"
                          (pointerup)="commitSlider('shape-outline-opacity')"
                          (keyup)="commitSlider('shape-outline-opacity')"
                          (focusout)="commitSlider('shape-outline-opacity')"
                          (csValueChange)="outlineOpacityValue($event)"
                      /></label>
                      <label
                        >虚线
                        <cs-select
                          csSize="sm"
                          csVariant="outlined"
                          [csValue]="shapeOutline.dash"
                          (csValueChange)="dashChangeValue($event)"
                        >
                          @for (dash of dashTypes; track dash.value) {
                            <cs-option
                              [csValue]="dash.value"
                              [csLabel]="dash.label"
                            />
                          }
                        </cs-select>
                      </label>
                      <label
                        >端点
                        <cs-select
                          csSize="sm"
                          csVariant="outlined"
                          [csValue]="shapeOutline.cap"
                          (csValueChange)="lineEnumChangeValue('cap', $event)"
                        >
                          <cs-option csValue="butt" csLabel="平头" />
                          <cs-option csValue="round" csLabel="圆头" />
                          <cs-option csValue="square" csLabel="方头" />
                        </cs-select>
                      </label>
                      <label
                        >连接
                        <cs-select
                          csSize="sm"
                          csVariant="outlined"
                          [csValue]="shapeOutline.join"
                          (csValueChange)="lineEnumChangeValue('join', $event)"
                        >
                          <cs-option csValue="miter" csLabel="尖角" />
                          <cs-option csValue="round" csLabel="圆角" />
                          <cs-option csValue="bevel" csLabel="斜角" />
                        </cs-select>
                      </label>
                      @if (state.features.lineArrows) {
                        <label
                          >起点箭头
                          <cs-select
                            csSize="sm"
                            csVariant="outlined"
                            [csValue]="shapeOutline.startArrow"
                            (csValueChange)="
                              arrowChangeValue('startArrow', $event)
                            "
                          >
                            @for (arrow of arrowTypes; track arrow.value) {
                              <cs-option
                                [csValue]="arrow.value"
                                [csLabel]="arrow.label"
                              />
                            }</cs-select
                        ></label>
                        <label
                          >终点箭头
                          <cs-select
                            csSize="sm"
                            csVariant="outlined"
                            [csValue]="shapeOutline.endArrow"
                            (csValueChange)="
                              arrowChangeValue('endArrow', $event)
                            "
                          >
                            @for (arrow of arrowTypes; track arrow.value) {
                              <cs-option
                                [csValue]="arrow.value"
                                [csLabel]="arrow.label"
                              />
                            }</cs-select
                        ></label>
                      }
                    }
                  </div>
                }
              </section>
              <section
                class="object-format__tab-section"
                data-object-format-section="shape-effects"
                [hidden]="selectedShapeSection !== 'shape-effects'"
              >
                <button
                  cs-button
                  csType="text"
                  csSize="sm"
                  type="button"
                  class="object-format__section-toggle"
                  [attr.aria-expanded]="isSectionOpen('shape-effects')"
                  (click)="toggleSection('shape-effects')"
                >
                  <span class="object-format__section-heading">阴影与发光</span>
                  <i class="bc_icon bc_xiajaintou" aria-hidden="true"></i>
                </button>
                @if (isSectionOpen("shape-effects")) {
                  <div class="object-format__section-body">
                    <label class="object-format__switch-row"
                      >阴影
                      <cs-switch
                        csSize="sm"
                        [csChecked]="shapeEffects.shadow.enabled"
                        (csCheckedChange)="
                          effectEnabledValue('shadow', $event)
                        "
                    /></label>
                    @if (shapeEffects.shadow.enabled) {
                      <div class="object-format__color-row">
                        <span>颜色</span>
                        <cs-color-picker
                          csMode="palette"
                          csSize="sm"
                          [csValue]="shapeEffects.shadow.color"
                          [csShowText]="true"
                          [csShowAlpha]="false"
                          [csAllowClear]="false"
                          (csChangeComplete)="
                            effectColorValue('shadow', $event.value)
                          "
                      /></div>
                      <label
                        >不透明度
                        <cs-slider
                          [csMin]="0"
                          [csMax]="100"
                          [csStep]="1"
                          csAriaLabel="阴影不透明度"
                          [csValue]="shapeEffects.shadow.opacity * 100"
                          (csValueChange)="
                            effectOpacityValue('shadow', $event)
                          "
                      /></label>
                      <label
                        >模糊
                        <cs-input-number
                          csSize="sm"
                          [csMin]="0"
                          [csMax]="100"
                          [csPrecision]="0"
                          [csValue]="shapeEffects.shadow.blur | objectFormatNumber: 1"
                          (csValueChange)="shadowNumberValue('blur', $event)"
                      /></label>
                      <label
                        >角度
                        <cs-input-number
                          csSize="sm"
                          [csMin]="-360"
                          [csMax]="360"
                          [csPrecision]="0"
                          [csValue]="shapeEffects.shadow.angle | objectFormatNumber: 1"
                          (csValueChange)="shadowNumberValue('angle', $event)"
                      /></label>
                      <label
                        >距离
                        <cs-input-number
                          csSize="sm"
                          [csMin]="0"
                          [csMax]="200"
                          [csPrecision]="0"
                          [csValue]="shapeEffects.shadow.distance | objectFormatNumber: 1"
                          (csValueChange)="
                            shadowNumberValue('distance', $event)
                          "
                      /></label>
                    }
                    <label class="object-format__switch-row"
                      >发光
                      <cs-switch
                        csSize="sm"
                        [csChecked]="shapeEffects.glow.enabled"
                        (csCheckedChange)="effectEnabledValue('glow', $event)"
                    /></label>
                    @if (shapeEffects.glow.enabled) {
                      <div class="object-format__color-row">
                        <span>颜色</span>
                        <cs-color-picker
                          csMode="palette"
                          csSize="sm"
                          [csValue]="shapeEffects.glow.color"
                          [csShowText]="true"
                          [csShowAlpha]="false"
                          [csAllowClear]="false"
                          (csChangeComplete)="
                            effectColorValue('glow', $event.value)
                          "
                      /></div>
                      <label
                        >不透明度
                        <cs-slider
                          [csMin]="0"
                          [csMax]="100"
                          [csStep]="1"
                          csAriaLabel="发光不透明度"
                          [csValue]="shapeEffects.glow.opacity * 100"
                          (csValueChange)="effectOpacityValue('glow', $event)"
                      /></label>
                      <label
                        >半径
                        <cs-input-number
                          csSize="sm"
                          [csMin]="0"
                          [csMax]="100"
                          [csPrecision]="0"
                          [csValue]="shapeEffects.glow.radius | objectFormatNumber: 1"
                          (csValueChange)="glowNumberValue($event)"
                      /></label>
                    }
                    @if (hasShapeEffectsDraft) {
                      <div class="object-format__confirm-row">
                        <button
                          cs-button
                          csType="text"
                          csSize="sm"
                          type="button"
                          (click)="cancelShapeEffects()"
                        >
                          取消
                        </button>
                        <button
                          cs-button
                          csType="primary"
                          csSize="sm"
                          type="button"
                          (click)="applyShapeEffects()"
                        >
                          应用
                        </button>
                      </div>
                    }
                  </div>
                }
              </section>
            }

            @if (panel === "text") {
              <cs-segmented
                class="object-format__tabs"
                csSize="small"
                [csBlock]="true"
                [csOptions]="textTabOptions"
                [ngModel]="selectedTextSection"
                (ngModelChange)="selectTextSection($event)"
                csAriaLabel="文字格式分类"
              />
              @if (state.features.textFrame) {
                <section
                  class="object-format__tab-section"
                  data-object-format-section="text-frame"
                  [hidden]="selectedTextSection !== 'text-frame'"
                >
                  <div class="object-format__section-title">
                    <button
                      cs-button
                      csType="text"
                      csSize="sm"
                      type="button"
                      class="object-format__section-toggle"
                      [attr.aria-expanded]="isSectionOpen('text-frame')"
                      (click)="toggleSection('text-frame')"
                    >
                      <span class="object-format__section-heading">文本框</span>
                      <i class="bc_icon bc_xiajaintou" aria-hidden="true"></i>
                    </button>
                  </div>
                  @if (isSectionOpen("text-frame")) {
                    <div class="object-format__section-body">
                      <div
                        class="object-format__grid object-format__grid--2 object-format__margin-grid"
                      >
                        @for (
                          side of marginSides;
                          track side.key;
                          let i = $index
                        ) {
                          <label
                            >{{ side.label }}边距
                            <cs-input-number
                              class="object-format__margin-input"
                              csSize="sm"
                              [csMin]="0"
                              [csMax]="1000"
                              [csPrecision]="0"
                              [csValue]="textFrame.margins[i] | objectFormatNumber: 1"
                              (csValueChange)="marginChangeValue(i, $event)"
                            />
                          </label>
                        }
                      </div>
                      <label
                        >文字方向
                        <cs-select
                          csSize="sm"
                          csVariant="outlined"
                          [csValue]="textFrame.direction"
                          (csValueChange)="directionChangeValue($event)"
                        >
                          <cs-option csValue="horizontal" csLabel="横排" />
                          <cs-option csValue="vertical-rl" csLabel="竖排" />
                          <cs-option csValue="rotate-90" csLabel="旋转 90°" />
                          <cs-option csValue="rotate-270" csLabel="旋转 270°" />
                        </cs-select>
                      </label>
                      <label
                        >水平对齐
                        <cs-select
                          csSize="sm"
                          csVariant="outlined"
                          [csValue]="textFrame.horizontalAlign"
                          (csValueChange)="horizontalAlignChangeValue($event)"
                        >
                          <cs-option csValue="left" csLabel="左对齐" />
                          <cs-option csValue="center" csLabel="居中" />
                          <cs-option csValue="right" csLabel="右对齐" />
                          <cs-option csValue="justify" csLabel="两端对齐" />
                        </cs-select>
                      </label>
                      <label
                        >垂直对齐
                        <cs-select
                          csSize="sm"
                          csVariant="outlined"
                          [csValue]="textFrame.verticalAlign"
                          (csValueChange)="verticalAlignChangeValue($event)"
                        >
                          <cs-option csValue="top" csLabel="顶端" />
                          <cs-option csValue="middle" csLabel="居中" />
                          <cs-option csValue="bottom" csLabel="底端" />
                        </cs-select>
                      </label>
                    </div>
                  }
                </section>
              }
              @if (state.features.textStyle) {
                <section
                  class="object-format__tab-section"
                  data-object-format-section="text-typography"
                  [hidden]="selectedTextSection !== 'text-typography'"
                >
                  <button
                    cs-button
                    csType="text"
                    csSize="sm"
                    type="button"
                    class="object-format__section-toggle"
                    [attr.aria-expanded]="isSectionOpen('text-typography')"
                    (click)="toggleSection('text-typography')"
                  >
                    <span class="object-format__section-heading">字体排版</span>
                    <i class="bc_icon bc_xiajaintou" aria-hidden="true"></i>
                  </button>
                  @if (isSectionOpen("text-typography")) {
                    <div class="object-format__section-body">
                      <label
                        >字体
                        <cs-select
                          csSize="sm"
                          csVariant="outlined"
                          [csValue]="textFontFamilyValue"
                          [csPlaceholder]="
                            state.values.textStyle.mixed
                              ? '多种字体'
                              : '选择字体'
                          "
                          [csShowSearch]="true"
                          [csVirtualScroll]="true"
                          (csValueChange)="textFontFamilyChangeValue($event)"
                        >
                          @for (font of fontOptions; track font.id) {
                            <cs-option
                              [csValue]="font.value"
                              [csLabel]="font.label"
                              csCustomContent
                            >
                              <span [style.font-family]="font.css">
                                {{ font.label }}
                              </span>
                            </cs-option>
                          }
                        </cs-select>
                      </label>
                      <label
                        >字号
                        <cs-input-number
                          csSize="sm"
                          [csMin]="4"
                          [csMax]="512"
                          [csPrecision]="2"
                          [csValue]="textStyle.fontSize | objectFormatNumber"
                          (csValueChange)="textNumberValue('fontSize', $event)"
                      /></label>
                      <label
                        >字距
                        <cs-input-number
                          csSize="sm"
                          [csMin]="-1"
                          [csMax]="5"
                          [csStep]="0.01"
                          [csPrecision]="2"
                          [csValue]="textStyle.letterSpacingEm | objectFormatNumber"
                          (csValueChange)="
                            textNumberValue('letterSpacingEm', $event)
                          "
                      /></label>
                      <label
                        >行高
                        <cs-input-number
                          csSize="sm"
                          [csMin]="0.5"
                          [csMax]="5"
                          [csStep]="0.05"
                          [csPrecision]="2"
                          [csValue]="textStyle.lineHeight | objectFormatNumber"
                          (csValueChange)="
                            textNumberValue('lineHeight', $event)
                          "
                      /></label>
                      <label
                        >字重
                        <cs-select
                          csSize="sm"
                          csVariant="outlined"
                          [csValue]="textStyle.fontWeight"
                          (csValueChange)="textFontWeightChangeValue($event)"
                        >
                          @for (weight of fontWeights; track weight.value) {
                            <cs-option
                              [csValue]="weight.value"
                              [csLabel]="weight.label"
                            />
                          }
                        </cs-select>
                      </label>
                    </div>
                  }
                </section>
                <section
                  class="object-format__tab-section"
                  data-object-format-section="text-effects"
                  [hidden]="selectedTextSection !== 'text-effects'"
                >
                  <div class="object-format__section-title">
                    <button
                      cs-button
                      csType="text"
                      csSize="sm"
                      type="button"
                      class="object-format__section-toggle"
                      [attr.aria-expanded]="isSectionOpen('text-effects')"
                      (click)="toggleSection('text-effects')"
                    >
                      <span class="object-format__section-heading"
                        >文字外观与效果</span
                      >
                      <i class="bc_icon bc_xiajaintou" aria-hidden="true"></i>
                    </button>
                  </div>
                  @if (isSectionOpen("text-effects")) {
                    <div class="object-format__section-body">
                      @if (simpleTextFill) {
                        <div class="object-format__color-row">
                          <span>{{ textColorState?.mixed ? '字体颜色（混合）' : '字体颜色' }}</span>
                          <cs-color-picker
                            csMode="palette"
                            csSize="sm"
                            [csValue]="textColorState ? textColorState.value : textStyle.fill.type === 'solid' ? textStyle.fill.color : null"
                            [csShowText]="true"
                            [csShowAlpha]="false"
                            [csAllowClear]="false"
                            (csOpenChange)="textColorOpenChange.emit($event)"
                            (csChangeComplete)="textColorValue($event.value)"
                          />
                        </div>
                        <label>字体不透明度
                          <cs-slider
                            [csMin]="0"
                            [csMax]="100"
                            [csStep]="1"
                            csAriaLabel="字体不透明度"
                            [csValue]="textOpacityPercent"
                            (pointerup)="commitSlider('text-fill-opacity')"
                            (keyup)="commitSlider('text-fill-opacity')"
                            (focusout)="commitSlider('text-fill-opacity')"
                            (csValueChange)="textOpacityValue($event)"
                          />
                        </label>
                      } @else {
                        @if (textFillState?.mixed) { <span>文字填充（混合）</span> }
                        <bc-shape-fill-panel
                          [paint]="textPaint"
                          [pictureEnabled]="false"
                          (paintChange)="paintChangeValue('text', $event)"
                          (paintOpenChange)="textColorOpenChange.emit($event)"
                        />
                        @if (showsPaintOpacity(textPaint)) {
                          <label
                            >文字填充不透明度
                            <cs-slider
                              [csMin]="0"
                              [csMax]="100"
                              [csStep]="1"
                              csAriaLabel="文字填充不透明度"
                              [csValue]="textOpacityPercent"
                              (pointerup)="commitSlider('text-fill-opacity')"
                              (keyup)="commitSlider('text-fill-opacity')"
                              (focusout)="commitSlider('text-fill-opacity')"
                              (csValueChange)="textFillOpacityValue($event)"
                          /></label>
                        }
                      }
                      <label class="object-format__switch-row"
                        >文字轮廓
                        <cs-switch
                          csSize="sm"
                          [csChecked]="textStyle.outline.type === 'line'"
                          (csCheckedChange)="textOutlineEnabledValue($event)"
                      /></label>
                      @if (textStyle.outline.type === "line") {
                        <div class="object-format__color-row">
                          <span>轮廓颜色</span>
                          <cs-color-picker
                            csMode="palette"
                            csSize="sm"
                            [csValue]="textStyle.outline.color"
                            [csShowText]="true"
                            [csShowAlpha]="false"
                            [csAllowClear]="false"
                            (csChangeComplete)="
                              textOutlineColorValue($event.value)
                            "
                        /></div>
                        <label
                          >轮廓宽度
                          <cs-input-number
                            csSize="sm"
                            [csMin]="0"
                            [csMax]="100"
                            [csStep]="0.25"
                            [csPrecision]="2"
                            [csValue]="textStyle.outline.width | objectFormatNumber: 0.25"
                            [csParser]="parseOutlineWidth"
                            (csValueChange)="textOutlineWidthValue($event)"
                        /></label>
                      }
                      <label class="object-format__switch-row"
                        >文字阴影
                        <cs-switch
                          csSize="sm"
                          [csChecked]="textStyle.effects.shadow.enabled"
                          (csCheckedChange)="
                            textEffectEnabledValue('shadow', $event)
                          "
                      /></label>
                      @if (textStyle.effects.shadow.enabled) {
                        <div class="object-format__color-row">
                          <span>阴影颜色</span>
                          <cs-color-picker
                            csMode="palette"
                            csSize="sm"
                            [csValue]="textStyle.effects.shadow.color"
                            [csShowText]="true"
                            [csShowAlpha]="false"
                            [csAllowClear]="false"
                            (csChangeComplete)="
                              textEffectColorValue('shadow', $event.value)
                            "
                        /></div>
                        <label
                          >阴影不透明度
                          <cs-slider
                            [csMin]="0"
                            [csMax]="100"
                            [csStep]="1"
                            csAriaLabel="文字阴影不透明度"
                            [csValue]="textStyle.effects.shadow.opacity * 100"
                            (csValueChange)="
                              textEffectOpacityValue('shadow', $event)
                            "
                        /></label>
                        <label
                          >阴影模糊
                          <cs-input-number
                            csSize="sm"
                            [csMin]="0"
                            [csMax]="100"
                            [csPrecision]="0"
                            [csValue]="textStyle.effects.shadow.blur | objectFormatNumber: 1"
                            (csValueChange)="
                              textShadowNumberValue('blur', $event)
                            "
                        /></label>
                        <label
                          >阴影角度
                          <cs-input-number
                            csSize="sm"
                            [csMin]="-360"
                            [csMax]="360"
                            [csPrecision]="0"
                            [csValue]="textStyle.effects.shadow.angle | objectFormatNumber: 1"
                            (csValueChange)="
                              textShadowNumberValue('angle', $event)
                            "
                        /></label>
                        <label
                          >阴影距离
                          <cs-input-number
                            csSize="sm"
                            [csMin]="0"
                            [csMax]="200"
                            [csPrecision]="0"
                            [csValue]="textStyle.effects.shadow.distance | objectFormatNumber: 1"
                            (csValueChange)="
                              textShadowNumberValue('distance', $event)
                            "
                        /></label>
                      }
                      <label class="object-format__switch-row"
                        >文字发光
                        <cs-switch
                          csSize="sm"
                          [csChecked]="textStyle.effects.glow.enabled"
                          (csCheckedChange)="
                            textEffectEnabledValue('glow', $event)
                          "
                      /></label>
                      @if (textStyle.effects.glow.enabled) {
                        <div class="object-format__color-row">
                          <span>发光颜色</span>
                          <cs-color-picker
                            csMode="palette"
                            csSize="sm"
                            [csValue]="textStyle.effects.glow.color"
                            [csShowText]="true"
                            [csShowAlpha]="false"
                            [csAllowClear]="false"
                            (csChangeComplete)="
                              textEffectColorValue('glow', $event.value)
                            "
                        /></div>
                        <label
                          >发光不透明度
                          <cs-slider
                            [csMin]="0"
                            [csMax]="100"
                            [csStep]="1"
                            csAriaLabel="文字发光不透明度"
                            [csValue]="textStyle.effects.glow.opacity * 100"
                            (csValueChange)="
                              textEffectOpacityValue('glow', $event)
                            "
                        /></label>
                        <label
                          >发光半径
                          <cs-input-number
                            csSize="sm"
                            [csMin]="0"
                            [csMax]="100"
                            [csPrecision]="0"
                            [csValue]="textStyle.effects.glow.radius | objectFormatNumber: 1"
                            (csValueChange)="textGlowRadiusValue($event)"
                        /></label>
                      }
                      <label
                        >Transform
                        <cs-select
                          csSize="sm"
                          csVariant="outlined"
                          [csValue]="textStyle.transform"
                          (csValueChange)="transformChangeValue($event)"
                        >
                          @for (
                            transform of transforms;
                            track transform.value
                          ) {
                            <cs-option
                              [csValue]="transform.value"
                              [csLabel]="transform.label"
                            />
                          }
                        </cs-select>
                      </label>
                      @if (hasTextEffectsDraft) {
                        <div class="object-format__confirm-row">
                          <button
                            cs-button
                            csType="text"
                            csSize="sm"
                            type="button"
                            (click)="cancelTextEffects()"
                          >
                            取消
                          </button>
                          <button
                            cs-button
                            csType="primary"
                            csSize="sm"
                            type="button"
                            (click)="applyTextEffects()"
                          >
                            应用
                          </button>
                        </div>
                      }
                    </div>
                  }
                </section>
              }
            }
          </div>
        </aside>
      }
    </div>
    }
    </bc-floating-toolbar>
  `,
  // 合并为同一个内联样式资源，避免 SCSS 构建复用首段而丢失设置区布局。
  styles: [
    `${OBJECT_FORMAT_POPUP_STYLES}
      .object-format__notice {
        margin-bottom: 8px;
        padding: 7px 8px;
        border-radius: 6px;
        color: #92400e;
        background: #fffbeb;
      }
      section {
        padding: 6px 0;
        border-bottom: 1px solid var(--bc-float-toolbar-divider-color, #e2e8f0);
        display: grid;
        grid-template-columns: minmax(0, 1fr);
        gap: 6px;
      }
      section:first-child {
        padding-top: 0;
      }
      section:last-child {
        padding-bottom: 0;
        border-bottom: 0;
      }
      h3 {
        margin: 0;
        color: var(--bc-color-text, #303846);
        font-size: 13px;
        font-weight: 600;
      }
      label,
      .object-format__color-row {
        display: grid;
        grid-template-columns: 72px minmax(0, 1fr);
        gap: 6px;
        align-items: center;
        min-width: 0;
      }
      label > input[cs-input],
      label > cs-input-number,
      label > cs-select,
      label > cs-color-picker,
      label > cs-slider {
        min-width: 0;
        width: 100%;
      }
      .object-format__color-row > cs-color-picker {
        justify-self: start;
        max-width: 100%;
      }
      label > cs-slider {
        /* CSES places the handle at 0/100% and translates it by half its
           width. Keep that visual extent inside the grid cell so it neither
           creates horizontal overflow nor gets clipped at the panel edge. */
        width: calc(100% - 24px);
        margin-inline: 12px;
      }
      .object-format__switch-row {
        grid-template-columns: minmax(0, 1fr) auto;
      }
      .object-format__slider-row {
        grid-template-columns: 72px minmax(0, 1fr) 30px;
      }
      .object-format__slider-row output {
        color: var(--bc-color-secondary, #697386);
        font-variant-numeric: tabular-nums;
        text-align: right;
      }
      .object-format__grid {
        display: grid;
        gap: 6px;
      }
      .object-format__grid--2 {
        grid-template-columns: 1fr 1fr;
      }
      .object-format__margin-grid > label {
        grid-template-columns: minmax(0, 1fr);
        align-items: stretch;
        gap: 2px;
        font-size: 11px;
      }
      .object-format__margin-input {
        --cs-input-number-height: var(--cs-sem-size-interactive-xs, 24px);
        --cs-input-number-padding: 4px;
      }
      .object-format__grid--3 {
        grid-template-columns: repeat(3, 1fr);
      }
      .object-format__grid button {
        justify-content: flex-start;
        width: 100%;
      }
      .object-format__section-title {
        display: none;
      }
      .object-format__section-title button {
        min-height: 24px;
        color: var(--cs-color-primary, var(--bc-color-primary, #4857e2));
      }
      .object-format__section-toggle {
        display: none;
      }
      .object-format__section-heading {
        font-size: 13px;
        font-weight: 600;
        pointer-events: none;
      }
      .object-format__section-toggle .bc_xiajaintou {
        margin-left: auto;
        font-size: 11px;
        transition: transform 160ms ease;
      }
      .object-format__section-toggle[aria-expanded="true"] .bc_xiajaintou {
        transform: rotate(180deg);
      }
      .object-format__section-body {
        display: grid;
        grid-template-columns: minmax(0, 1fr);
        gap: 6px;
        min-width: 0;
      }
      .object-format__picture-config {
        display: grid;
        gap: 6px;
        min-width: 0;
      }
      .object-format__confirm-row {
        position: sticky;
        bottom: -8px;
        display: flex;
        z-index: 1;
        justify-content: flex-end;
        gap: 6px;
        margin: 2px -2px -8px;
        padding: 6px 2px;
        background: var(--bc-float-toolbar-bg, #fff);
        border-top: 1px solid var(--bc-float-toolbar-divider-color, #e2e8f0);
      }
      @media (max-width: 720px), (max-height: 680px) {
        .object-format__panel {
          max-height: min(520px, calc(100vh - 24px), var(--bc-floating-toolbar-content-height, 520px));
        }
        section {
          padding-block: 6px;
        }
      }
    `,
  ],
})
export class ObjectFormatToolbarComponent {
  readonly cdr = inject(ChangeDetectorRef);

  readonly toolbarState = input(new FloatingToolbarState());
  @Input() doc?: BlockCraft.Doc;
  @Input({ required: true }) state!: BlockObjectFormatSelectionState;
  readonly side = input<"left" | "right">("right");
  @Input() activeLayout: BlockObjectLayout | null = null;
  @Input() supportedLayouts: readonly BlockObjectLayout[] =
    BLOCK_OBJECT_LAYOUT_OPTIONS.map((item) => item.value);
  readonly groupSelection = input(false);
  /** Effective color of the command's text range; omitted for legacy consumers. */
  @Input() textColorState?: {value: string | null; mixed: boolean};
  @Input() textFillState?: {value: ObjectPaint | null; mixed: boolean; opacity?: number | null};
  readonly textColorOpenChange = output<boolean>();
  readonly action = output<ObjectFormatToolbarAction>();
  protected readonly popup = new ObjectFormatPopupState<ObjectFormatPanel>();
  readonly panelChange = outputFromObservable(this.popup.panelChange);

  // Keep the established compact rail-first interaction. Selecting an object
  // must not force a large panel open beside it.
  get activePanel(): ObjectFormatPanel | null { return this.popup.activePanel; }
  set activePanel(value: ObjectFormatPanel | null) { this.popup.activePanel = value; }
  readonly panels: Array<{value: ObjectFormatPanel; label: string; icon: string}> = [
    { value: "layout" as const, label: "布局与排列", icon: "bc_buju" },
    { value: "shape" as const, label: "形状选项", icon: "bc_tuxing" },
    { value: "text" as const, label: "文本选项", icon: "bc_wenben" },
  ];
  get layoutOptions() {
    return BLOCK_OBJECT_LAYOUT_OPTIONS.filter((item) =>
      this.supportedLayouts.includes(item.value),
    ).map((item) => ({
      ...item,
      action: item.value === "inline" ? "wrap" : item.value,
    }));
  }
  readonly planeAlignOptions = BLOCK_OBJECT_PLANE_ALIGNMENT_OPTIONS.map(
    (item) => ({
      ...item,
      action:
        item.value === "horizontal-center"
          ? "page-center"
          : `page-${item.value}`,
    }),
  );
  readonly objectActions = [
    { action: "align-left", label: "左对齐", icon: "bc_align2left" },
    { action: "align-center", label: "水平居中", icon: "bc_align2center" },
    { action: "align-right", label: "右对齐", icon: "bc_align2right" },
    { action: "align-top", label: "顶端对齐", icon: "bc_align2top" },
    { action: "align-middle", label: "垂直居中", icon: "bc_align2middle" },
    { action: "align-bottom", label: "底端对齐", icon: "bc_align2bottom" },
    { action: "distribute-x", label: "水平分布", icon: "bc_hengxiangfenbu" },
    { action: "distribute-y", label: "垂直分布", icon: "bc_zongxiangfenbu" },
    { action: "group", label: "组合", icon: "bc_combination" },
    { action: "ungroup", label: "取消组合", icon: "bc_quxiaozuhe" },
  ] as const;
  protected get canChangeShapeType(): boolean {
    return this.state.targets.length > 0 && this.state.targets.every(
      (target) => target.capability.kind !== "shape",
    );
  }
  get shapeTabOptions(): CsSegmentedOptions {
    return [
      { value: "shape-fill", label: "填充" },
      { value: "shape-outline", label: "轮廓" },
      ...(this.canChangeShapeType ? [{ value: "shape-type", label: "形状" }] : []),
      { value: "shape-effects", label: "效果" },
    ];
  }
  protected get selectedShapeSection(): ObjectFormatSection {
    const selected = this.activeShapeSection();
    return selected === "shape-type" && !this.canChangeShapeType
      ? "shape-fill"
      : selected;
  }
  readonly fontOptions = OBJECT_TEXT_FONT_OPTIONS;
  readonly fontWeights = [
    { value: 400, label: "常规 400" },
    { value: 500, label: "中等 500" },
    { value: 600, label: "半粗 600" },
    { value: 700, label: "粗体 700" },
    { value: 800, label: "特粗 800" },
    { value: 900, label: "黑体 900" },
  ] as const;
  readonly pictureFits: Array<{ value: ObjectPictureFit; label: string }> = [
    { value: "cover", label: "覆盖" },
    { value: "contain", label: "适应" },
    { value: "stretch", label: "拉伸" },
  ];
  readonly dashTypes: Array<{ value: ObjectLineDash; label: string }> = [
    { value: "solid", label: "实线" },
    { value: "dot", label: "点线" },
    { value: "dash", label: "短划线" },
    { value: "dash-dot", label: "点划线" },
    { value: "long-dash", label: "长划线" },
    { value: "long-dash-dot", label: "长点划线" },
  ];
  readonly arrowTypes = [
    { value: "none", label: "无" },
    { value: "triangle", label: "三角形" },
    { value: "stealth", label: "燕尾" },
    { value: "diamond", label: "菱形" },
    { value: "oval", label: "椭圆" },
  ] as const;
  readonly transforms: Array<{ value: ObjectTextTransform; label: string }> = [
    { value: "none", label: "无转换" },
    { value: "slant-left", label: "左倾斜" },
    { value: "slant-right", label: "右倾斜" },
    { value: "slant-up", label: "向上倾斜" },
    { value: "slant-down", label: "向下倾斜" },
    { value: "perspective-left", label: "左透视" },
    { value: "perspective-right", label: "右透视" },
    { value: "perspective-up", label: "上透视" },
    { value: "perspective-down", label: "下透视" },
    { value: "wide", label: "加宽" },
    { value: "narrow", label: "变窄" },
    { value: "tall", label: "拉高" },
    { value: "short", label: "压低" },
    { value: "inflate", label: "膨胀" },
    { value: "deflate", label: "收缩" },
    { value: "arch-up", label: "向上弧形" },
    { value: "arch-down", label: "向下弧形" },
    { value: "circle", label: "圆形" },
    { value: "wave", label: "波浪" },
  ];
  readonly marginSides = [
    { key: "top", label: "上" },
    { key: "right", label: "右" },
    { key: "bottom", label: "下" },
    { key: "left", label: "左" },
  ];
  private readonly pendingSliderPatches = new Map<
    ObjectFormatSliderKey,
    ObjectFormatPatch
  >();
  private textFillDraft: ObjectPaint | null = null;
  private shapeEffectsDraft: ObjectEffects | null = null;
  private textEffectsDraft: ObjectEffects | null = null;
  private readonly collapsedSections = signal<ReadonlySet<ObjectFormatSection>>(
    new Set(),
  );
  readonly activeShapeSection = signal<ObjectFormatSection>("shape-fill");
  readonly activeTextSection = signal<ObjectFormatSection>("text-frame");


  protected readonly parseOutlineWidth = (text: string): number | null => {
    const value = Number(text);
    return text.trim() && Number.isFinite(value)
      ? quantizeObjectFormatNumber(value, 0.25)
      : null;
  };

  get isMultiSelection(): boolean {
    return this.state.blockIds.length > 1;
  }
  get isGroupSelection(): boolean {
    return this.groupSelection();
  }
  get showsAbsoluteLayoutTools(): boolean {
    return this.activeLayout === "under" || this.activeLayout === "over";
  }
  protected get simpleTextFill(): boolean {
    // Mixed selections use the common controls whenever a text box participates.
    return this.state.targets.some(target => target.capability.kind === "text-box");
  }
  get textTabOptions(): CsSegmentedOptions {
    return [
      ...(this.state.features.textFrame
        ? [{ value: "text-frame", label: "文本框" }]
        : []),
      ...(this.state.features.textStyle
        ? [
            { value: "text-typography", label: "字体" },
            { value: "text-effects", label: "外观" },
          ]
        : []),
    ];
  }
  get selectedTextSection(): ObjectFormatSection {
    const selected = this.activeTextSection();
    if (selected === "text-frame" && this.state.features.textFrame) {
      return selected;
    }
    if (
      (selected === "text-typography" || selected === "text-effects") &&
      this.state.features.textStyle
    ) {
      return selected;
    }
    return this.state.features.textFrame ? "text-frame" : "text-typography";
  }
  get shapeFill() {
    return (
      this.state.values.shapeFill.value ??
      this.state.targets[0].format.shapeFill!
    );
  }
  get shapeOutline() {
    return (
      this.state.values.shapeOutline.value ??
      this.state.targets[0].format.shapeOutline!
    );
  }
  get shapeEffects() {
    if (this.shapeEffectsDraft) return this.shapeEffectsDraft;
    return (
      this.state.values.shapeEffects.value ??
      this.state.targets[0].format.shapeEffects!
    );
  }
  get textFrame() {
    return (
      this.state.values.textFrame.value ??
      this.state.targets[0].format.textFrame!
    );
  }
  get textStyle() {
    const style =
      this.state.values.textStyle.value ??
      this.state.targets[0].format.textStyle!;
    return this.textEffectsDraft
      ? { ...style, effects: this.textEffectsDraft }
      : style;
  }

  get textPaint(): ObjectPaint {
    return this.textFillDraft ?? this.textFillState?.value ?? this.textStyle.fill;
  }

  get hasShapeEffectsDraft(): boolean {
    return this.shapeEffectsDraft !== null;
  }

  get hasTextEffectsDraft(): boolean {
    return this.textEffectsDraft !== null;
  }

  isPanelVisible(panel: ObjectFormatPanel): boolean {
    if (panel === "animation") return !!this.doc?.objectAnimation && this.state.blockIds.every(id => this.doc!.objectAnimation.supports(id));
    if (panel === "shape") return this.state.features.shape;
    if (panel === "text") {
      return Boolean(
        this.state.features.textFrame || this.state.features.textStyle,
      );
    }
    return true;
  }

  isObjectActionVisible(
    action: (typeof this.objectActions)[number]["action"],
  ): boolean {
    return action === "ungroup" ? this.isGroupSelection : this.isMultiSelection;
  }

  open(panel: ObjectFormatPanel): void {
    if (this.activePanel !== null) this.cancelEffectDrafts();
    this.popup.toggle(panel);
  }
  readonly animationConfirm = output<void>();
  dismissAnimation(reason: 'confirm' | undefined): void {
    this.close();
    if (reason === 'confirm') this.animationConfirm.emit();
  }

  close(): void {
    this.commitPendingSliders();
    this.cancelEffectDrafts();
    this.popup.close();
  }
  isSectionOpen(section: ObjectFormatSection): boolean {
    return !this.collapsedSections().has(section);
  }
  toggleSection(section: ObjectFormatSection): void {
    this.collapsedSections.update((current) => {
      const next = new Set(current);
      if (next.has(section)) next.delete(section);
      else next.add(section);
      return next;
    });
    this.popup.changed();
  }
  selectShapeSection(value: string | number): void {
    if (value === "shape-type" && !this.canChangeShapeType) return;
    if (
      value === "shape-fill" ||
      value === "shape-outline" ||
      value === "shape-type" ||
      value === "shape-effects"
    ) {
      if (
        this.activeShapeSection() === "shape-effects" &&
        value !== "shape-effects"
      ) {
        this.cancelShapeEffects();
      }
      this.activeShapeSection.set(value);
      this.popup.changed();
    }
  }
  selectTextSection(value: string | number): void {
    if (
      value === "text-frame" ||
      value === "text-typography" ||
      value === "text-effects"
    ) {
      if (
        this.activeTextSection() === "text-effects" &&
        value !== "text-effects"
      ) {
        this.cancelTextEffects();
      }
      this.activeTextSection.set(value);
      this.popup.changed();
    }
  }
  layout(value: string): void {
    this.action.emit({ name: "layout", value });
  }
  isLayoutActive(value: BlockObjectLayout): boolean {
    return this.activeLayout === value;
  }
  percent(value: number): string {
    return `${Math.round(value * 100)}%`;
  }
  stringValue(key: "shapeType"): string {
    return this.state.values[key].value ?? "";
  }
  shapeLabel(shapeType: string): string {
    return getShapeDefinition(shapeType as ShapeKind).label;
  }

  shapeTypeChangeValue(value: unknown): void {
    if (this.canChangeShapeType && typeof value === "string" && value) {
      this.patch({ shapeType: value });
    }
  }
  paintChangeValue(target: "shape" | "text", paint: ObjectPaint): void {
    if (target === "shape") {
      this.patch({ shapeFill: paint });
      return;
    }
    if (paint.type === "picture") return;
    const patch = {textStyle: {...this.textStyle, fill: paint}};
    if (this.state.targets.every(target => target.capability.kind === 'shape' || target.capability.kind === 'text-box')) {
      this.action.emit({name: 'patch', patch, textFill: paint});
    } else this.patch(patch);
  }
  pictureSourceValue(paint: ObjectPaint): string {
    return paint.type === "picture" ? paint.src : "";
  }
  hasUserPicture(paint: ObjectPaint): boolean {
    return paint.type === "picture" && Boolean(paint.src);
  }
  showsPaintOpacity(paint: ObjectPaint): boolean {
    return (
      paint.type !== "none" &&
      (paint.type !== "picture" || this.hasUserPicture(paint))
    );
  }
  paintOpacity(paint: ObjectPaint): number {
    return paint.type === "none" ? 0 : paint.opacity;
  }
  pictureUrlChange(event: Event): void {
    const fill =
      this.shapeFill.type === "picture"
        ? this.shapeFill
        : createObjectPaint("picture");
    this.patch({ shapeFill: { ...fill, src: valueFrom(event) } });
  }
  pictureFitChangeValue(value: unknown): void {
    if (!isStringEnum(value, PICTURE_FITS) || this.shapeFill.type !== "picture") return;
    this.patch({ shapeFill: { ...this.shapeFill, fit: value } });
  }
  picturePositionValue(
    key: "positionX" | "positionY",
    sliderValue: CsSliderValue,
  ): void {
    const fill = this.shapeFill;
    if (fill.type !== "picture") return;
    const axis = key === "positionX" ? "x" : "y";
    this.stageSlider(`shape-fill-position-${axis}`, {
      shapeFill: { ...fill, [key]: singleSliderValue(sliderValue) },
    });
  }
  fillOpacityValue(value: CsSliderValue): void {
    if (this.shapeFill.type === "none") return;
    this.stageSlider("shape-fill-opacity", {
      shapeFill: { ...this.shapeFill, opacity: singleSliderValue(value) / 100 },
    });
  }
  outlineEnabledChangeValue(value: boolean): void {
    this.patch({
      shapeOutline: { ...this.shapeOutline, type: value ? "line" : "none" },
    });
  }
  outlineColorChangeValue(value: string | null): void {
    if (value)
      this.patch({ shapeOutline: { ...this.shapeOutline, color: value } });
  }
  outlineNumberChangeValue(key: "width", value: number | null): void {
    if (value !== null)
      this.patch({ shapeOutline: { ...this.shapeOutline, [key]: quantizeObjectFormatNumber(value, 0.25) } });
  }
  outlineOpacityValue(value: CsSliderValue): void {
    this.stageSlider("shape-outline-opacity", {
      shapeOutline: {
        ...this.shapeOutline,
        opacity: singleSliderValue(value) / 100,
      },
    });
  }
  dashChangeValue(value: unknown): void {
    if (isStringEnum(value, LINE_DASHES))
      this.patch({ shapeOutline: { ...this.shapeOutline, dash: value } });
  }
  lineEnumChangeValue(key: "cap" | "join", value: unknown): void {
    if (key === "cap" && isStringEnum(value, LINE_CAPS)) {
      this.patch({ shapeOutline: { ...this.shapeOutline, cap: value } });
    } else if (key === "join" && isStringEnum(value, LINE_JOINS)) {
      this.patch({ shapeOutline: { ...this.shapeOutline, join: value } });
    }
  }
  arrowChangeValue(key: "startArrow" | "endArrow", value: unknown): void {
    if (isStringEnum(value, LINE_ARROWS))
      this.patch({ shapeOutline: { ...this.shapeOutline, [key]: value } });
  }
  effectEnabledValue(key: "shadow" | "glow", value: boolean): void {
    this.updateShapeEffectsDraft({
      ...this.shapeEffects,
      [key]: { ...this.shapeEffects[key], enabled: value },
    });
  }
  shadowNumberValue(
    key: "blur" | "angle" | "distance",
    value: number | null,
  ): void {
    if (value !== null)
      this.updateShapeEffectsDraft({
        ...this.shapeEffects,
        shadow: { ...this.shapeEffects.shadow, [key]: value },
      });
  }
  glowNumberValue(value: number | null): void {
    if (value !== null)
      this.updateShapeEffectsDraft({
        ...this.shapeEffects,
        glow: { ...this.shapeEffects.glow, radius: value },
      });
  }
  effectColorValue(key: "shadow" | "glow", value: string | null): void {
    if (value)
      this.updateShapeEffectsDraft({
        ...this.shapeEffects,
        [key]: { ...this.shapeEffects[key], color: value },
      });
  }
  effectOpacityValue(key: "shadow" | "glow", value: CsSliderValue): void {
    this.updateShapeEffectsDraft({
      ...this.shapeEffects,
      [key]: {
        ...this.shapeEffects[key],
        opacity: singleSliderValue(value) / 100,
      },
    });
  }

  applyShapeEffects(): void {
    const effects = this.shapeEffectsDraft;
    if (!effects) return;
    this.shapeEffectsDraft = null;
    this.patch({ shapeEffects: effects });
  }

  cancelShapeEffects(): void {
    if (!this.shapeEffectsDraft) return;
    this.shapeEffectsDraft = null;
    this.action.emit({ name: "restore-preview" });
  }
  get supportsContentAutoFit(): boolean {
    return !this.state.values.textFrame.mixed && this.state.targets.length > 0 && this.state.targets.every(target => {
      const frame = target.format.textFrame;
      if (!frame) return false;
      if (target.capability.kind === "text-box" || target.capability.kind === "shape")
        return frame.direction === "horizontal" || frame.direction === "vertical-rl";
      return target.capability.kind === "word-art" && frame.direction === "horizontal" &&
        !["arch-up", "arch-down", "circle", "wave"].includes(target.format.textStyle!.transform);
    });
  }
  autoFitChangeValue(value: unknown): void {
    if (this.supportsContentAutoFit && (value === "none" || value === "resize-shape"))
      this.patch({ textFrame: { ...this.textFrame, autoFit: value } });
  }
  marginChangeValue(index: number, value: number | null): void {
    if (value === null) return;
    const margins = [...this.textFrame.margins] as [
      number,
      number,
      number,
      number,
    ];
    margins[index] = value;
    this.patch({ textFrame: { ...this.textFrame, margins } });
  }
  directionChangeValue(value: unknown): void {
    if (isStringEnum(value, TEXT_DIRECTIONS))
      this.patch({ textFrame: { ...this.textFrame, direction: value } });
  }
  horizontalAlignChangeValue(value: unknown): void {
    if (isStringEnum(value, TEXT_HORIZONTAL_ALIGNS))
      this.patch({ textFrame: { ...this.textFrame, horizontalAlign: value } });
  }
  verticalAlignChangeValue(value: unknown): void {
    if (isStringEnum(value, TEXT_VERTICAL_ALIGNS))
      this.patch({ textFrame: { ...this.textFrame, verticalAlign: value } });
  }
  get textFontFamilyValue(): string | null {
    return this.state.values.textStyle.mixed
      ? null
      : resolveObjectTextFontValue(this.textStyle.fontFamily);
  }
  textFontFamilyChangeValue(value: unknown): void {
    if (
      typeof value !== "string" ||
      !OBJECT_TEXT_FONT_OPTIONS.some((font) => font.value === value)
    )
      return;
    this.patch({ textStyle: { ...this.textStyle, fontFamily: value } });
  }
  textNumberValue(
    key: "fontSize" | "letterSpacingEm" | "lineHeight",
    value: number | null,
  ): void {
    if (value !== null)
      this.patch({ textStyle: { ...this.textStyle, [key]: value } });
  }
  textFontWeightChangeValue(value: unknown): void {
    if (
      typeof value !== "number" ||
      !this.fontWeights.some((weight) => weight.value === value)
    ) {
      return;
    }
    this.patch({
      textStyle: {
        ...this.textStyle,
        fontWeight: value as ObjectTextStyle["fontWeight"],
      },
    });
  }
  textItalicValue(value: boolean): void {
    this.patch({
      textStyle: { ...this.textStyle, fontStyle: value ? "italic" : "normal" },
    });
  }
  protected textColorValue(color: string | null): void {
    if (!color) return;
    const fill = this.textStyle.fill;
    this.action.emit({
      name: 'patch',
      patch: {textStyle: {...this.textStyle, fill: {
        type: 'solid', color, opacity: fill.type === 'none' ? 1 : fill.opacity,
      }}},
      textColor: color,
    });
  }
  protected get textOpacityPercent(): number {
    return Math.round((this.textFillDraft ? this.paintOpacity(this.textFillDraft) : this.textFillState?.opacity ?? this.paintOpacity(this.textPaint)) * 100);
  }
  protected textOpacityValue(value: CsSliderValue): void {
    const fill = this.textStyle.fill;
    // A legacy no-fill value still needs to become visible through this control.
    const paint = fill.type === "none"
      ? createObjectPaint("solid", this.state.targets[0].capability.defaults.textStyle?.fill)
      : fill;
    this.stageSlider("text-fill-opacity", {
      textStyle: {
        ...this.textStyle,
        fill: {
          ...paint,
          opacity: singleSliderValue(value) / 100,
        },
      },
    });
  }
  textFillOpacityValue(value: CsSliderValue): void {
    const fill = this.textPaint;
    if (fill.type === 'none') return;
    const paint = {...fill, opacity: singleSliderValue(value) / 100};
    if (!this.state.targets.every(target => target.capability.kind === 'shape' || target.capability.kind === 'text-box')) {
      this.stageSlider('text-fill-opacity', {textStyle: {...this.textStyle, fill: paint}});
      return;
    }
    this.textFillDraft = paint;
    // A range fill must never preview by mutating the enclosing object.
    this.pendingSliderPatches.set('text-fill-opacity', {textStyle: {...this.textStyle, fill: paint}});
  }

  textOutlineEnabledValue(value: boolean): void {
    this.patch({
      textStyle: {
        ...this.textStyle,
        outline: value
          ? this.textStyle.outline.type === "line"
            ? { ...this.textStyle.outline }
            : { type: "line", color: "#000000", width: 1 }
          : { type: "none" },
      },
    });
  }
  textOutlineColorValue(value: string | null): void {
    if (value)
      this.patch({
        textStyle: {
          ...this.textStyle,
          outline: {
            type: "line",
            color: value,
            width:
              this.textStyle.outline.type === "line"
                ? this.textStyle.outline.width
                : 1,
          },
        },
      });
  }
  textOutlineWidthValue(value: number | null): void {
    if (value !== null)
      this.patch({
        textStyle: {
          ...this.textStyle,
          outline: {
            type: "line",
            color:
              this.textStyle.outline.type === "line"
                ? this.textStyle.outline.color
                : "#000000",
            width: quantizeObjectFormatNumber(value, 0.25),
          },
        },
      });
  }
  textEffectEnabledValue(key: "shadow" | "glow", value: boolean): void {
    this.updateTextEffectsDraft({
      ...this.textStyle.effects,
      [key]: { ...this.textStyle.effects[key], enabled: value },
    });
  }
  textEffectColorValue(key: "shadow" | "glow", value: string | null): void {
    if (value)
      this.updateTextEffectsDraft({
        ...this.textStyle.effects,
        [key]: { ...this.textStyle.effects[key], color: value },
      });
  }
  textShadowNumberValue(
    key: "blur" | "angle" | "distance",
    value: number | null,
  ): void {
    if (value !== null)
      this.updateTextEffectsDraft({
        ...this.textStyle.effects,
        shadow: { ...this.textStyle.effects.shadow, [key]: value },
      });
  }
  textGlowRadiusValue(value: number | null): void {
    if (value !== null)
      this.updateTextEffectsDraft({
        ...this.textStyle.effects,
        glow: { ...this.textStyle.effects.glow, radius: value },
      });
  }

  textEffectOpacityValue(key: "shadow" | "glow", value: CsSliderValue): void {
    this.updateTextEffectsDraft({
      ...this.textStyle.effects,
      [key]: {
        ...this.textStyle.effects[key],
        opacity: singleSliderValue(value) / 100,
      },
    });
  }

  applyTextEffects(): void {
    const effects = this.textEffectsDraft;
    if (!effects) return;
    this.textEffectsDraft = null;
    const style =
      this.state.values.textStyle.value ??
      this.state.targets[0].format.textStyle!;
    this.patch({ textStyle: { ...style, effects } });
  }

  cancelTextEffects(): void {
    if (!this.textEffectsDraft) return;
    this.textEffectsDraft = null;
    this.action.emit({ name: "restore-preview" });
  }

  reapplyEffectDraftPreview(): void {
    if (this.shapeEffectsDraft) {
      this.preview({ shapeEffects: this.shapeEffectsDraft });
    }
    if (this.textEffectsDraft) {
      const style =
        this.state.values.textStyle.value ??
        this.state.targets[0].format.textStyle!;
      this.preview({ textStyle: { ...style, effects: this.textEffectsDraft } });
    }
  }
  transformChangeValue(value: unknown): void {
    if (isStringEnum(value, TEXT_TRANSFORMS))
      this.patch({ textStyle: { ...this.textStyle, transform: value } });
  }
  commitSlider(key: ObjectFormatSliderKey): void {
    const patch = this.pendingSliderPatches.get(key);
    if (!patch) return;
    this.pendingSliderPatches.delete(key);
    if (key === 'text-fill-opacity' && this.textFillDraft) {
      const textFill = this.textFillDraft;
      this.textFillDraft = null;
      this.action.emit({name: 'patch', patch, textFillOpacity: textFill.type === 'none' ? 1 : textFill.opacity});
    } else this.patch(patch);
  }
  private stageSlider(
    key: ObjectFormatSliderKey,
    patch: ObjectFormatPatch,
  ): void {
    this.pendingSliderPatches.set(key, patch);
    this.preview(patch);
  }
  private commitPendingSliders(): void {
    for (const key of [...this.pendingSliderPatches.keys()])
      this.commitSlider(key);
  }
  private updateShapeEffectsDraft(effects: ObjectEffects): void {
    this.shapeEffectsDraft = normalizeObjectEffects(storeObjectEffects(effects));
    this.preview({ shapeEffects: this.shapeEffectsDraft });
  }
  private updateTextEffectsDraft(effects: ObjectEffects): void {
    this.textEffectsDraft = normalizeObjectEffects(storeObjectEffects(effects));
    const style =
      this.state.values.textStyle.value ??
      this.state.targets[0].format.textStyle!;
    this.preview({ textStyle: { ...style, effects: this.textEffectsDraft } });
  }
  private cancelEffectDrafts(): void {
    if (!this.shapeEffectsDraft && !this.textEffectsDraft) return;
    this.shapeEffectsDraft = null;
    this.textEffectsDraft = null;
    this.action.emit({ name: "restore-preview" });
  }
  private patch(patch: ObjectFormatPatch): void {
    this.action.emit({ name: "patch", patch });
  }
  private preview(patch: ObjectFormatPatch): void {
    this.action.emit({ name: "preview", patch });
  }
}

function valueFrom(event: Event): string {
  return (event.target as HTMLInputElement | HTMLSelectElement).value;
}
function singleSliderValue(value: CsSliderValue): number {
  return Array.isArray(value) ? value[0] : value;
}

function isStringEnum<T extends string>(
  value: unknown,
  values: readonly T[],
): value is T {
  return typeof value === "string" && values.some((option) => option === value);
}

const PICTURE_FITS = [
  "cover",
  "contain",
  "stretch",
] as const satisfies readonly ObjectPictureFit[];
const LINE_DASHES = [
  "solid",
  "dot",
  "dash",
  "dash-dot",
  "long-dash",
  "long-dash-dot",
] as const satisfies readonly ObjectLineDash[];
const LINE_CAPS = [
  "butt",
  "round",
  "square",
] as const satisfies readonly ObjectLineCap[];
const LINE_JOINS = [
  "miter",
  "round",
  "bevel",
] as const satisfies readonly ObjectLineJoin[];
const LINE_ARROWS = [
  "none",
  "triangle",
  "stealth",
  "diamond",
  "oval",
] as const satisfies readonly ObjectLineArrow[];
const TEXT_DIRECTIONS = [
  "horizontal",
  "vertical-rl",
  "rotate-90",
  "rotate-270",
] as const satisfies readonly ObjectTextDirection[];
const TEXT_HORIZONTAL_ALIGNS = [
  "left",
  "center",
  "right",
  "justify",
] as const satisfies readonly ObjectTextHorizontalAlign[];
const TEXT_VERTICAL_ALIGNS = [
  "top",
  "middle",
  "bottom",
] as const satisfies readonly ObjectTextVerticalAlign[];
const TEXT_TRANSFORMS = [
  "none",
  "slant-left",
  "slant-right",
  "slant-up",
  "slant-down",
  "perspective-left",
  "perspective-right",
  "perspective-up",
  "perspective-down",
  "wide",
  "narrow",
  "tall",
  "short",
  "inflate",
  "deflate",
  "arch-up",
  "arch-down",
  "circle",
  "wave",
] as const satisfies readonly ObjectTextTransform[];

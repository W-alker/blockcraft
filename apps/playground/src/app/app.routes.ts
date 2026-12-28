import { Routes } from '@angular/router'
import { AppComponent } from './app.component'
import { PlaygroundShowcaseComponent } from './playground-showcase/playground-showcase.component'

/**
 * '' → 开源级 Playground Showcase（Plate + BlockNote 风格，自动加载精选文档 + 右侧多标签检视台）。
 * 'debug' → 完整工程调试工作台（保留全部 26 项底层调试操作、IME/协同压测、虚拟化预取与 E2E 入口）。
 * 'tests/floating-text' → 浮动文字自适应与虚拟渲染测试页。
 * 'template' → 模板装饰设计页（左调试 + 中编辑 + 右装饰面板），懒加载。
 * 'template/use' → 使用模版页（左调试 + 中编辑，无插入面板），渲染真实数据，懒加载。
 */
export const routes: Routes = [
  { path: '', component: PlaygroundShowcaseComponent },
  { path: 'debug', component: AppComponent },
  {
    path: 'examples/object-selection',
    loadComponent: () => import('./object-selection-example/object-selection-example.component')
      .then(m => m.ObjectSelectionExampleComponent),
  },
  {
    path: 'tests/region-content-composition',
    loadComponent: () => import('./region-content-composition-test/region-content-composition-test.component')
      .then(m => m.RegionContentCompositionTestComponent),
  },
  {
    path: 'tests/floating-text',
    loadComponent: () =>
      import('./floating-text-test/floating-text-test.component').then(m => m.FloatingTextTestComponent),
  },
  {
    path: 'tests/overlay-zoom',
    loadComponent: () =>
      import('./overlay-zoom-test/overlay-zoom-test.component').then(m => m.OverlayZoomTestComponent),
  },
  {
    path: 'tests/bg-tag-navigation',
    loadComponent: () =>
      import('./bg-tag-navigation-test/bg-tag-navigation-test.component').then(m => m.BgTagNavigationTestComponent),
  },
  {
    path: 'template',
    loadComponent: () =>
      import('./template-deco/template-page.component').then(m => m.TemplatePageComponent),
  },
  {
    path: 'template/use',
    loadComponent: () =>
      import('./template-deco/template-use-page.component').then(m => m.TemplateUsePageComponent),
  },
]

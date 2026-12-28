import { Routes } from '@angular/router'
import { AppComponent } from './app.component'

/**
 * '' → 主 playground（编辑器 / Snapshot Viewer）。
 * 'tests/floating-text' → 浮动文字自适应与虚拟渲染测试页。
 * 'template' → 模板装饰设计页（左调试 + 中编辑 + 右装饰面板），懒加载。
 * 'template/use' → 使用模版页（左调试 + 中编辑，无插入面板），渲染真实数据，懒加载。
 */
export const routes: Routes = [
  { path: '', component: AppComponent },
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

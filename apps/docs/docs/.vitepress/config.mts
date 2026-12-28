import { defineConfig } from 'vitepress';

const base = process.env.DOCS_BASE || '/';

export default defineConfig({
  title: 'BlockCraft',
  description:
    'A modern Angular Zoneless & Yjs CRDT block editor framework with standalone packages and AI-native tooling.',
  base,
  cleanUrls: true,
  lastUpdated: true,
  head: [
    ['link', { rel: 'icon', type: 'image/svg+xml', href: `${base}logo.svg` }],
  ],
  themeConfig: {
    logo: '/logo.svg',
    siteTitle: 'BlockCraft',
    search: {
      provider: 'local',
    },
    socialLinks: [
      { icon: 'github', link: 'https://github.com/W-alker/blockcraft' },
    ],
    footer: {
      message: 'Released under the MIT License.',
      copyright: 'Copyright © 2024-present BlockCraft Contributors',
    },
  },
  locales: {
    root: {
      label: 'English',
      lang: 'en-US',
      themeConfig: {
        nav: [
          { text: 'Guide', link: '/guide/getting-started', activeMatch: '/guide/' },
          { text: 'Extensibility', link: '/extensibility/custom-block', activeMatch: '/extensibility/' },
          { text: 'Standalone', link: '/standalone/overview', activeMatch: '/standalone/' },
          { text: 'AI & Agent', link: '/ai/overview', activeMatch: '/ai/' },
          { text: 'Testing & OSS', link: '/reference/testing-and-oss', activeMatch: '/reference/' },
          { text: 'Playground', link: '/playground/', target: '_self' },
        ],
        sidebar: [
          {
            text: 'Guide',
            items: [
              { text: 'Getting Started', link: '/guide/getting-started' },
              { text: 'Blocks, Plugins & Experiences', link: '/guide/blocks-and-plugins' },
              { text: 'Collaboration & Uploads', link: '/guide/collaboration' },
              { text: 'Theming & Pagination', link: '/guide/theming' },
              { text: 'Core Architecture (Deep Dive)', link: '/guide/architecture' },
              { text: 'Virtual Rendering Design', link: '/guide/virtual-rendering' },
            ],
          },
          {
            text: 'Extensibility',
            items: [
              { text: 'Custom Blocks', link: '/extensibility/custom-block' },
              { text: 'Custom Plugins & Hotkeys', link: '/extensibility/custom-plugin' },
              { text: 'Inline Embeds & Adapters', link: '/extensibility/custom-embed-and-adapters' },
            ],
          },
          {
            text: 'Standalone Subpackages',
            items: [
              { text: 'Framework-Agnostic Packages', link: '/standalone/overview' },
            ],
          },
          {
            text: 'AI & Agent',
            items: [
              { text: 'AI Skill Pack & Document Agent', link: '/ai/overview' },
            ],
          },
          {
            text: 'Quality & Open Source',
            items: [
              { text: 'Testing, Gates & OSS Checklist', link: '/reference/testing-and-oss' },
            ],
          },
        ],
        editLink: {
          pattern: 'https://github.com/W-alker/blockcraft/edit/best/apps/docs/docs/:path',
          text: 'Edit this page on GitHub',
        },
        outline: {
          level: [2, 3],
          label: 'On this page',
        },
      },
    },
    zh: {
      label: '简体中文',
      lang: 'zh-CN',
      link: '/zh/',
      description:
        '基于 Angular 全 Zoneless 与 Yjs CRDT 的现代块级协同富文本编辑框架，内置零框架独立子包与 AI-Native 能力。',
      themeConfig: {
        nav: [
          { text: '使用指南', link: '/zh/guide/getting-started', activeMatch: '/zh/guide/' },
          { text: '扩展开发', link: '/zh/extensibility/custom-block', activeMatch: '/zh/extensibility/' },
          { text: '独立子包', link: '/zh/standalone/overview', activeMatch: '/zh/standalone/' },
          { text: 'AI 与 Agent', link: '/zh/ai/overview', activeMatch: '/zh/ai/' },
          { text: '测试与开源', link: '/zh/reference/testing-and-oss', activeMatch: '/zh/reference/' },
          { text: '在线体验', link: '/playground/', target: '_self' },
        ],
        sidebar: [
          {
            text: '使用指南',
            items: [
              { text: '快速开始', link: '/zh/guide/getting-started' },
              { text: '内置块、插件与五档体验', link: '/zh/guide/blocks-and-plugins' },
              { text: '实时协同、上传与修订', link: '/zh/guide/collaboration' },
              { text: '主题定制、缩放与分页', link: '/zh/guide/theming' },
              { text: '核心架构原理（深潜）', link: '/zh/guide/architecture' },
              { text: '大文档虚拟渲染设计', link: '/zh/guide/virtual-rendering' },
            ],
          },
          {
            text: '扩展开发',
            items: [
              { text: '创建自定义 Block', link: '/zh/extensibility/custom-block' },
              { text: '创建 Plugin 与快捷键', link: '/zh/extensibility/custom-plugin' },
              { text: '行内 Embed 与导入导出 Adapter', link: '/zh/extensibility/custom-embed-and-adapters' },
            ],
          },
          {
            text: '零框架独立子包',
            items: [
              { text: '跨框架与纯 Node 子包总览', link: '/zh/standalone/overview' },
            ],
          },
          {
            text: 'AI 与文档 Agent',
            items: [
              { text: 'AI 技能包与 Document Agent', link: '/zh/ai/overview' },
            ],
          },
          {
            text: '工程质量与开源准备',
            items: [
              { text: '测试体系、9 项门禁与开源清单', link: '/zh/reference/testing-and-oss' },
            ],
          },
        ],
        editLink: {
          pattern: 'https://github.com/W-alker/blockcraft/edit/best/apps/docs/docs/:path',
          text: '在 GitHub 上编辑此页',
        },
        outline: {
          level: [2, 3],
          label: '本页目录',
        },
        docFooter: {
          prev: '上一页',
          next: '下一页',
        },
        lastUpdated: {
          text: '最后更新于',
        },
        returnToTopLabel: '回到顶部',
        sidebarMenuLabel: '菜单',
        darkModeSwitchLabel: '主题切换',
      },
    },
  },
});

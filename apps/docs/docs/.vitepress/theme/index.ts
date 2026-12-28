import type { Theme } from 'vitepress';
import DefaultTheme from 'vitepress/theme';
import BlockCraftHome from './components/BlockCraftHome.vue';
import './custom.css';

export default {
  extends: DefaultTheme,
  enhanceApp({ app }) {
    app.component('BlockCraftHome', BlockCraftHome);
  },
} satisfies Theme;

import { createApp } from 'vue'
import ElementPlus from 'element-plus'
import ContextMenu from '@imengyu/vue3-context-menu'
import 'element-plus/dist/index.css'
import '@imengyu/vue3-context-menu/lib/vue3-context-menu.css'
import App from './App.vue'
import { i18n } from './i18n'
import './styles/glass.css'

createApp(App).use(i18n).use(ElementPlus).use(ContextMenu).mount('#app')

import {definePlugin} from '@type32/vertex-plugin'
import {h} from 'vue'
import {type Config, setContext} from './context'
import {desktop} from './desktop'
import Kitty from './Kitty.vue'
import {api} from './things'
import './style.css'

export default definePlugin<Config>({
    setup(ctx) {
        setContext(ctx)
        ctx.windows.define({id: 'desk', component: () => import('./Desk.vue')})
        if (ctx.window.kind === 'plugin') return
        // Other plugins' things to do, cheers and reminders.
        ctx.provide(api, {events: ['onNudge']})

        ctx.onSession((_, lifetime) => {
            const {out, letOut, callBack} = desktop(ctx, lifetime)
            ctx.views.overlay({
                id: 'furball',
                when: () => ctx.config.value.shown && !out.value,
                component: async () => ({render: () => h(Kitty, {ctx})}),
            })
            ctx.commands.register({
                id: 'let-out',
                label: 'plugins.furball.commands.letOut',
                icon: 'i-lucide-cat',
                palette: true,
                enabled: () => !out.value,
                run: letOut,
            })
            ctx.commands.register({
                id: 'call-back',
                label: 'plugins.furball.commands.callBack',
                icon: 'i-lucide-cat',
                palette: true,
                enabled: () => out.value,
                run: callBack,
            })
        })
    },
})

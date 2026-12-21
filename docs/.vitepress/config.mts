import { defineConfig } from 'vitepress';

const base = process.env.DOCS_BASE ?? '/jsus-store/';

export default defineConfig({
    base,
    title: 'jsus-store',
    description:
        'Zero-allocation, runtime-agnostic standard library of data structures, lazy pipelines, async primitives, and single-pass parsers for TypeScript & JavaScript.',
    cleanUrls: true,
    lastUpdated: true,

    head: [
        ['meta', { name: 'theme-color', content: '#3b82f6' }],
    ],

    themeConfig: {
        logo: undefined,
        siteTitle: 'jsus-store',

        search: {
            provider: 'local',
        },

        nav: [
            { text: 'Guide', link: '/guide/01-architecture-and-errors', activeMatch: '/guide/' },
            { text: 'Benchmarks', link: '/guide/08-benchmarks' },
            { text: 'llms.txt', link: `${base}llms-full.txt`, target: '_blank' },
        ],

        sidebar: {
            '/guide/': [
                {
                    text: 'Foundation',
                    items: [
                        { text: '1. Architecture & Errors', link: '/guide/01-architecture-and-errors' },
                        { text: '2. Core Containers', link: '/guide/02-core-containers' },
                    ],
                },
                {
                    text: 'Data Structures & Algorithms',
                    items: [
                        { text: '3. Trees, Heaps & Graphs', link: '/guide/03-trees-heaps-and-graphs' },
                        { text: '4. Eviction Caches', link: '/guide/04-caches' },
                        { text: '5. Pipelines & Algorithms', link: '/guide/05-pipelines-and-algorithms' },
                    ],
                },
                {
                    text: 'Async, Parsing & Performance',
                    items: [
                        { text: '6. Async, Network & History', link: '/guide/06-async-network-and-history' },
                        { text: '7. Zero-RegExp Parsers', link: '/guide/07-parsing' },
                        { text: '8. Benchmarks', link: '/guide/08-benchmarks' },
                    ],
                },
            ],
        },

        outline: {
            level: [2, 3],
            label: 'On this page',
        },

        socialLinks: [
            { icon: 'github', link: 'https://github.com' },
        ],

        footer: {
            message: 'Released under the MIT License.',
            copyright: 'Copyright © 2026-present Vyacheslav Mishin',
        },

        docFooter: {
            prev: 'Previous chapter',
            next: 'Next chapter',
        },
    },

    markdown: {
        math: true,
    },

    /*
     * Uncomment after translating chapters into docs/ru/guide/:
     *
     * locales: {
     *   root: { label: 'English', lang: 'en' },
     *   ru: {
     *     label: 'Русский',
     *     lang: 'ru',
     *     themeConfig: { ... }
     *   }
     * }
     */
});

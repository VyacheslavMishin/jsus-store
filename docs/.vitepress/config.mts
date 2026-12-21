import { defineConfig } from 'vitepress';

const base = process.env.DOCS_BASE ?? '/jsus-store/';

export default defineConfig({
    base,
    title: 'jsus-store',
    description:
        'Zero-allocation, runtime-agnostic standard library of data structures, lazy pipelines, async primitives, and single-pass parsers for TypeScript & JavaScript.',
    cleanUrls: true,
    lastUpdated: true,

    markdown: {
        math: true,
    },

    head: [
        ['meta', { name: 'theme-color', content: '#3b82f6' }],
    ],

    themeConfig: {
        siteTitle: 'jsus-store',

        search: {
            provider: 'local',
            options: {
                locales: {
                    ru: {
                        translations: {
                            button: {
                                buttonText: 'Поиск',
                                buttonAriaLabel: 'Поиск по документации',
                            },
                            modal: {
                                noResultsText: 'Ничего не найдено по запросу',
                                resetButtonTitle: 'Сбросить поиск',
                                footer: {
                                    selectText: 'выбрать',
                                    navigateText: 'навигация',
                                    closeText: 'закрыть',
                                },
                            },
                        },
                    },
                },
            },
        },

        socialLinks: [
            { icon: 'github', link: 'https://github.com' }, // добавь /VyacheslavMishin/jsus-store
        ],

        footer: {
            message: 'Released under the MIT License.',
            copyright: 'Copyright © 2026-present Vyacheslav Mishin',
        },
    },

    locales: {
        root: {
            label: 'English',
            lang: 'en',
            themeConfig: {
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
                    level: [1, 2],
                    label: 'On this page',
                },
                docFooter: {
                    prev: 'Previous chapter',
                    next: 'Next chapter',
                },
            },
        },

        ru: {
            label: 'Русский',
            lang: 'ru',
            link: '/ru/',
            description:
                'Стандартная библиотека структур данных, ленивых конвейеров, асинхронных примитивов и однопроходных парсеров без лишних аллокаций для TypeScript и JavaScript.',
            themeConfig: {
                nav: [
                    { text: 'Учебник', link: '/ru/guide/01-architecture-and-errors', activeMatch: '/ru/guide/' },
                    { text: 'Бенчмарки', link: '/ru/guide/08-benchmarks' },
                    { text: 'llms.txt', link: `${base}llms-full.txt`, target: '_blank' },
                ],
                sidebar: {
                    '/ru/guide/': [
                        {
                            text: 'Основы',
                            items: [
                                { text: '1. Архитектура и ошибки', link: '/ru/guide/01-architecture-and-errors' },
                                { text: '2. Базовые контейнеры', link: '/ru/guide/02-core-containers' },
                            ],
                        },
                        {
                            text: 'Структуры данных и алгоритмы',
                            items: [
                                { text: '3. Деревья, кучи и графы', link: '/ru/guide/03-trees-heaps-and-graphs' },
                                { text: '4. Кэши с вытеснением', link: '/ru/guide/04-caches' },
                                { text: '5. Пайплайны и алгоритмы', link: '/ru/guide/05-pipelines-and-algorithms' },
                            ],
                        },
                        {
                            text: 'Async, парсинг и скорость',
                            items: [
                                { text: '6. Async, сеть и история', link: '/ru/guide/06-async-network-and-history' },
                                { text: '7. Парсеры без RegExp', link: '/ru/guide/07-parsing' },
                                { text: '8. Бенчмарки', link: '/ru/guide/08-benchmarks' },
                            ],
                        },
                    ],
                },
                outline: {
                    level: [1, 2],
                    label: 'На этой странице',
                },
                docFooter: {
                    prev: 'Предыдущая глава',
                    next: 'Следующая глава',
                },
            },
        },
    },
});

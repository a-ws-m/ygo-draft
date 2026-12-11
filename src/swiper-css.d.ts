/**
 * Ambient declarations for Swiper's stylesheets.
 *
 * Swiper exports CSS without type declarations, so side-effect imports like
 * `import 'swiper/css'` fail `svelte-check` under `verbatimModuleSyntax`.
 */
declare module 'swiper/css';
declare module 'swiper/css/*';

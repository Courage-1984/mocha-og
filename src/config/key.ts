/** Compare paths without a trailing slash or index.html. */
export const pageKey = (path: string) => path.replace(/index\.html$/, '').replace(/\/+$/, '') || '/';

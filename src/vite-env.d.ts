/// <reference types="vite/client" />

declare module '@tauri-apps/plugin-dialog' {
  export type DialogFilter = { name: string; extensions: string[] };
  export type OpenDialogOptions = {
    multiple?: boolean;
    directory?: boolean;
    defaultPath?: string;
    filters?: DialogFilter[];
  };
  export function open(
    options?: OpenDialogOptions,
  ): Promise<string | string[] | null>;
}

declare module "*.vue" {
  import type { DefineComponent } from "vue";
  const component: DefineComponent<{}, {}, any>;
  export default component;
}

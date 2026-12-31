/// <reference types="vite/client" />

interface FolioLitBuildInfo {
  version: string;
  commitSha: string;
  commitMessage: string;
  commitDate: string;
  builtAt: string;
}

declare const __FOLIOLIT_BUILD_INFO__: FolioLitBuildInfo;

declare module 'archiver' {
  export interface ZipArchiveOptions {
    zlib?: {
      level?: number;
    };
    store?: boolean;
    comment?: string;
  }

  export class ZipArchive {
    constructor(options?: ZipArchiveOptions);
    pipe<T extends NodeJS.WritableStream>(destination: T): T;
    file(filePath: string, data: { name: string }): this;
    append(source: string | Buffer | NodeJS.ReadableStream, data: { name: string }): this;
    on(event: 'error', listener: (err: Error) => void): this;
    on(event: 'warning', listener: (err: Error) => void): this;
    finalize(): Promise<void>;
  }
}

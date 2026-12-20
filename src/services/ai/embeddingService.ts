export class EmbeddingService {
  private queries = 0;
  get querying() { return this.queries > 0; }
  private worker: Worker | null = null;
  private pendingRequests = new Map<string, { resolve: (val: any) => void; reject: (err: any) => void }>();
  private isReady = false;
  private onProgressCallback: ((progress: number, file?: string) => void) | null = null;

  private _loadedModel: string | null = null;
  private model = 'Xenova/all-MiniLM-L6-v2';

  configure(name: string) {
    if (name !== this.model) this.unload();
    this.model = name;
  }

  install(): Promise<void> {
    const worker = this.initWorker();
    const id = crypto.randomUUID();
    return new Promise((resolve, reject) => {
      this.pendingRequests.set(id, { resolve, reject });
      worker.postMessage({ type: 'INIT', id, modelName: this.model });
    });
  }

  public setProgressCallback(cb: (progress: number, file?: string) => void) {
    this.onProgressCallback = cb;
  }

  /** Returns the model name that was actually loaded by the worker, or null if not yet loaded. */
  public getLoadedModel(): string | null {
    return this._loadedModel;
  }

  private initWorker(): Worker {
    if (!this.worker) {
      this.worker = new Worker(
        new URL('./embedding.worker.ts', import.meta.url),
        { type: 'module' }
      );

      this.worker.onmessage = (e: MessageEvent) => {
        const { type, id, vectors, vector, error, progress, file, loadedModel } = e.data;

        if (loadedModel) this._loadedModel = loadedModel;

        if (type === 'MODEL_DOWNLOAD_PROGRESS' && this.onProgressCallback) {
          this.onProgressCallback(progress, file);
        } else if (type === 'READY') {
          this.isReady = true;
        }

        if (id && this.pendingRequests.has(id)) {
          const { resolve, reject } = this.pendingRequests.get(id)!;
          this.pendingRequests.delete(id);

          if (type === 'ERROR') {
            reject(new Error(error));
          } else if (type === 'EMBED_BATCH_DONE') {
            resolve(vectors);
          } else if (type === 'EMBED_QUERY_DONE') {
            resolve(vector);
          } else {
            resolve(null);
          }
        }
      };

      this.worker.onerror = (err) => {
        console.error('Embedding worker error:', err);
        this.unload();
      };
    }
    return this.worker;
  }

  public async embedTexts(texts: string[], modelName = this.model): Promise<number[][]> {
    if (texts.length === 0) return [];
    const worker = this.initWorker();
    const id = `batch_${Date.now()}_${Math.random()}`;

    return new Promise((resolve, reject) => {
      this.pendingRequests.set(id, { resolve, reject });
      worker.postMessage({ type: 'EMBED_BATCH', id, texts, modelName });
    });
  }

  public async embedQuery(text: string, modelName = this.model): Promise<number[]> {
    if (!text.trim()) return [];
    const worker = this.initWorker();
    const id = `query_${Date.now()}_${Math.random()}`;
    this.queries++;
    return new Promise<number[]>((resolve, reject) => {
      this.pendingRequests.set(id, { resolve, reject });
      worker.postMessage({ type: 'EMBED_QUERY', id, text, modelName });
    }).finally(() => { this.queries--; });
  }

  public isModelReady(): boolean {
    return this.isReady;
  }

  public unload() {
    if (this.worker) {
      this.worker.postMessage({ type: 'UNLOAD' });
      this.worker.terminate();
      this.worker = null;
      this.isReady = false;
      this._loadedModel = null;
      for (const request of this.pendingRequests.values()) request.reject(new Error('Model unloaded'));
      this.pendingRequests.clear();
    }
  }
}

export let embeddingService = new EmbeddingService();

// A failed download or incompatible ONNX model must leave the live worker intact.
export async function prepareModel(name: string, width: number, progress: (percent: number, file?: string) => void) {
  const candidate = new EmbeddingService();
  candidate.configure(name);
  candidate.setProgressCallback(progress);
  try {
    await candidate.install();
    const sample = await candidate.embedQuery('test');
    if (sample.length !== width || !sample.every(Number.isFinite)) throw new Error('Unexpected embedding');
    const previous = embeddingService;
    embeddingService = candidate;
    previous.unload();
  } catch (error) {
    candidate.unload();
    throw error;
  }
}

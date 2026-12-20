import { useState } from 'react';
import { ChevronDown, Loader2, Search, Sparkles } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useAiStore } from '@/store/aiStore';
import { searchModel, searchModels } from '@/services/ai/searchModels';

export function SearchModelPicker({ expanded = false,deferIndexing=false }: { expanded?: boolean;deferIndexing?:boolean }) {
  const { t } = useTranslation();
  const settings = useAiStore(s => s.settings);
  const installing = useAiStore(s => s.installingModel);
  const failed = useAiStore(s => s.failedModel);
  const progress = useAiStore(s => s.modelDownloadProgress);
  const indexing = useAiStore(s => s.isIndexing);
  const counts = useAiStore(s => s.indexingProgress);
  const update = useAiStore(s => s.updateSettings);
  const [open, setOpen] = useState(expanded);
  const [choice, setChoice] = useState<string>();
  const current = searchModel(settings.embeddingModel);
  const enabled = settings.semanticEnabled;
  const selected = searchModel(installing ?? choice ?? settings.embeddingModel) ?? searchModels[0];
  const same = enabled && selected.id === current?.id;
  const Icon = enabled ? Sparkles : Search;
  return (
    <div className="min-w-0 shrink-0 text-xs text-gray-700 dark:text-zinc-200">
      <button type="button" aria-expanded={open} onClick={() => { setOpen(!open); setChoice(undefined); }}
        className="flex w-full items-center gap-2 py-1 cursor-pointer text-left">
        <Icon size={14} className="text-purple-500 shrink-0" />
        <span className="font-medium">{enabled ? t('modelActive', { name: current?.name }) : t('modelOff')}</span>
        {!deferIndexing&&indexing && <span className="text-[11px] tabular-nums">{counts.current}/{counts.total}</span>}
        <span className="ml-auto shrink-0 text-mac-accent">{open ? t('modelClose') : t('modelManage')}</span>
        <ChevronDown size={14} className={open ? 'rotate-180' : ''} />
      </button>
      {installing && <div role="status" className="flex gap-2 items-center py-1 text-purple-600 dark:text-purple-300">
        <Loader2 size={13} className="animate-spin" />
        {t('modelPreparing', { name: selected.name })}
        {progress && progress.progress < 100 && <span>{progress.progress}%</span>}
      </div>}
      {failed && <p role="alert" className="py-1 text-amber-700 dark:text-amber-300">
        {t('modelFailed', { name: searchModel(failed)?.name })}
      </p>}
      {open && <div className="mt-1 space-y-2 rounded-xl bg-gray-100/80 p-3 dark:bg-zinc-800/80">
        <label className="block font-medium">
          {t('modelSelect')}
          <select className="han-model-select mt-1 block w-full rounded-lg border border-gray-200 bg-white p-2 dark:bg-zinc-900 dark:border-zinc-700"
            disabled={!!installing} value={selected.id} onChange={e => setChoice(e.target.value)}>
            {searchModels.map(model => <option key={model.id} value={model.id}>
              {model.name} · ~{model.downloadMB} MB{enabled && current === model ? ' · ' + t('modelCurrent') : ''}
            </option>)}
          </select>
        </label>
        <p>{t(selected.hint)} · HAN · GitHub Pages · {t('modelWidth', { count: selected.width })}</p>
        <p className="text-[11px] leading-relaxed text-gray-500 dark:text-zinc-400">{t('aiEmbeddingStrategy')}</p>
        <div className="flex flex-wrap items-center gap-2">
          {!same && <button type="button" disabled={!!installing}
            onClick={() => update({ embeddingModel: selected.id, semanticEnabled: true },deferIndexing)}
            className="rounded-lg bg-mac-accent px-3 py-2 font-semibold text-white cursor-pointer disabled:opacity-50">
            {t('modelDownload', { size: selected.downloadMB })}
          </button>}
          {enabled && <button type="button" disabled={!!installing} onClick={() => update({ semanticEnabled: false },deferIndexing)}
            className="rounded-lg px-2 py-2 text-gray-600 dark:text-zinc-300 hover:underline cursor-pointer disabled:opacity-50">
            {t('modelDisable')}
          </button>}
        </div>
      </div>}
    </div>
  );
}

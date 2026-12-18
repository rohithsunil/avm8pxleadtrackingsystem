import { leadName } from '../../shared/constants.js';
import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ChevronRightIcon, ListIcon, PlusIcon, SearchIcon, Table2Icon, UsersRoundIcon } from 'lucide-react';
import { api, storage } from '@/lib/api.js';
import LeadTable from '@/components/LeadTable.jsx';
import { aed, count, isWaiting, timeAgo } from '@/lib/format.js';
import { CHANNEL_DOT } from '@/lib/leadFields.js';
import { useSession } from '@/session.jsx';
import { ErrorAlert, LoadingBlock, PageHeader, StatusBadge } from '@/components/app.jsx';
import { Frame, FramePanel } from '@/components/reui/frame';
import { Badge } from '@/components/reui/badge';
import { Button } from '@/components/ui/button';
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty';
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { cn } from '@/lib/utils';

const FILTERS = ['All', 'New', 'Quoted', 'Won', 'Follow up'];
// Two lists, like AVM's sheet: qualified leads, and lost leads in their own tab.
const TABS = [
  { value: 'qualified', label: 'Qualified leads' },
  { value: 'lost', label: 'Lost leads' },
];

function initials(name) {
  return name
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0])
    .join('')
    .toUpperCase();
}

// Avatar tint cycles through AVM's CMYK by name, purely decorative.
const TINTS = ['bg-brand-cyan/15 text-info-foreground', 'bg-brand-magenta/12 text-[#9c0f5c]', 'bg-brand-yellow/35 text-[#6d6700]', 'bg-foreground/[0.07] text-foreground'];
const tint = (name) => TINTS[[...name].reduce((s, c) => s + c.charCodeAt(0), 0) % TINTS.length];

export function LeadRow({ lead, followupDays }) {
  const waiting = isWaiting(lead, followupDays);
  const name = leadName(lead);
  return (
    <Link
      to={`/leads/${lead.id}`}
      className={cn('group flex items-center gap-3 px-4 py-3.5 transition-colors hover:bg-muted/50 md:gap-4 md:px-5', lead.duplicate && 'opacity-55')}
    >
      <span className={cn('grid size-10 shrink-0 place-items-center rounded-full text-sm font-bold', tint(name))}>
        {initials(name.replace(/^\+/, '#'))}
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <p className="truncate font-semibold">{name}</p>
          {waiting && (
            <Badge variant="warning-light" radius="full" size="sm">
              Follow up
            </Badge>
          )}
          {lead.duplicate && (
            <Badge variant="outline" radius="full" size="sm">
              Duplicate
            </Badge>
          )}
        </div>
        <p className="truncate text-sm text-muted-foreground">
          {[lead.business_name, lead.service, lead.status === 'Lost' && lead.lost_reason].filter(Boolean).join(' · ')}
        </p>
      </div>
      <div className="hidden w-32 text-right md:block">
        <p className={cn('num text-sm', lead.status === 'Won' ? 'font-semibold' : 'text-muted-foreground')}>{lead.amount ? aed(lead.amount) : ''}</p>
        <p className="flex items-center justify-end gap-1.5 text-xs text-muted-foreground">
          <span className={cn('size-1.5 rounded-full', CHANNEL_DOT[lead.channel])} />
          {lead.channel}
        </p>
      </div>
      <div className="flex w-[5.5rem] flex-col items-end gap-1">
        <StatusBadge status={lead.status} />
        <span className="text-xs text-muted-foreground">{timeAgo(lead.created_at)}</span>
      </div>
      <ChevronRightIcon className="hidden size-4 text-muted-foreground/50 transition-transform group-hover:translate-x-0.5 md:block" />
    </Link>
  );
}

export default function Leads() {
  const { role, options } = useSession();
  const followupDays = options.followupDays;
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') === 'lost' ? 'lost' : 'qualified';
  const lostTab = tab === 'lost';
  const filter = lostTab ? 'All' : params.get('filter') ?? 'All';
  const [search, setSearch] = useState(params.get('q') ?? '');
  const [state, setState] = useState({ loading: true, leads: [], hasMore: false, error: '', totals: null });
  const [view, setViewState] = useState(() => storage.get('avm:leads-view') ?? 'table');
  const setView = (v) => {
    setViewState(v);
    storage.set('avm:leads-view', v);
  };
  // After an edit in the table, refresh just the totals (one row, same filters).
  async function refreshTotals() {
    try {
      const { totals } = await api(`/leads?${filterQuery({ limit: '1' })}`);
      setState((s) => ({ ...s, totals }));
    } catch {
      /* totals are a nicety */
    }
  }
  const created = (lead) => {
    setState((s) => ({ ...s, leads: [lead, ...s.leads] }));
    refreshTotals();
  };
  const updated = (lead) => {
    setState((s) => ({ ...s, leads: s.leads.map((l) => (l.id === lead.id ? lead : l)) }));
    refreshTotals();
  };

  // Debounce typing, then keep the search in the URL so Back returns to it.
  useEffect(() => {
    const t = setTimeout(() => {
      const next = new URLSearchParams(params);
      if (search) next.set('q', search);
      else next.delete('q');
      if (next.toString() !== params.toString()) setParams(next, { replace: true });
    }, 300);
    return () => clearTimeout(t);
  }, [search]); // eslint-disable-line react-hooks/exhaustive-deps

  function filterQuery(extra) {
    const query = new URLSearchParams(extra);
    const q = params.get('q');
    if (q) query.set('q', q);
    if (lostTab) {
      query.set('status', 'Lost');
      return query;
    }
    query.set('lost', '0');
    if (filter === 'Follow up') {
      query.set('followup', '1');
      query.set('days', String(followupDays));
    } else if (filter !== 'All') query.set('status', filter);
    return query;
  }

  async function load(offset = 0) {
    const query = filterQuery({ limit: '30', offset: String(offset) });
    try {
      const data = await api(`/leads?${query}`);
      setState((s) => ({ loading: false, error: '', hasMore: data.hasMore, totals: data.totals, leads: offset ? [...s.leads, ...data.leads] : data.leads }));
    } catch (err) {
      setState((s) => ({ ...s, loading: false, error: err.message }));
    }
  }

  useEffect(() => {
    setState((s) => ({ ...s, loading: true }));
    load(0);
  }, [params.toString()]); // eslint-disable-line react-hooks/exhaustive-deps

  function pickTab(t) {
    const next = new URLSearchParams();
    if (params.get('q')) next.set('q', params.get('q'));
    if (t === 'lost') next.set('tab', 'lost');
    setParams(next, { replace: true });
  }

  function pickFilter(f) {
    const next = new URLSearchParams(params);
    if (!f || f === 'All') next.delete('filter');
    else next.set('filter', f);
    setParams(next, { replace: true });
  }

  const logPath = role === 'agency' ? '/log' : '/';
  const filtered = params.get('q') || filter !== 'All';

  return (
    <div>
      <PageHeader
        eyebrow="Pipeline"
        title="Leads"
        description={lostTab ? 'Leads that did not convert, with the reason. A number and a reason is enough.' : 'Newest first. Type straight into the table, or open a lead for more.'}
        action={
          <div className="flex items-center gap-2">
            <ToggleGroup value={[view]} onValueChange={(v) => v[0] && setView(v[0])} spacing={0} variant="outline" className="hidden md:flex" aria-label="View">
              <ToggleGroupItem value="table" className="h-10 gap-1.5 bg-card px-3 aria-pressed:bg-foreground aria-pressed:text-background">
                <Table2Icon /> Table
              </ToggleGroupItem>
              <ToggleGroupItem value="list" className="h-10 gap-1.5 bg-card px-3 aria-pressed:bg-foreground aria-pressed:text-background">
                <ListIcon /> List
              </ToggleGroupItem>
            </ToggleGroup>
            {role === 'agency' && (
              <Button className="h-10 rounded-xl px-4 md:hidden" nativeButton={false} render={<Link to="/log" />}>
                <PlusIcon data-icon="inline-start" /> Log lead
              </Button>
            )}
          </div>
        }
      />

      <div className="mb-4 space-y-3">
        <InputGroup className="h-11 rounded-xl bg-card md:h-10">
          <InputGroupAddon>
            <SearchIcon />
          </InputGroupAddon>
          <InputGroupInput type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search business, customer or number" aria-label="Search leads" className="text-base md:text-sm" />
        </InputGroup>
        <div className="flex gap-1 border-b" role="tablist" aria-label="Lead lists">
          {TABS.map((t) => (
            <button
              key={t.value}
              type="button"
              role="tab"
              aria-selected={tab === t.value}
              onClick={() => pickTab(t.value)}
              className={cn(
                '-mb-px border-b-2 px-3 py-2 text-sm font-semibold transition-colors',
                tab === t.value ? 'border-foreground text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground',
              )}
            >
              {t.label}
            </button>
          ))}
        </div>
        {!lostTab && (
        <div className="-mx-4 overflow-x-auto px-4 pb-1 md:mx-0 md:px-0">
          <ToggleGroup value={[filter]} onValueChange={(v) => pickFilter(v[0])} spacing={2} aria-label="Filter leads">
            {FILTERS.map((f) => (
              <ToggleGroupItem
                key={f}
                value={f}
                variant="outline"
                className="h-9 shrink-0 rounded-full bg-card px-4 font-semibold aria-pressed:border-foreground aria-pressed:bg-foreground aria-pressed:text-background"
              >
                {f}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        </div>
        )}
      </div>

      {lostTab && state.totals && state.totals.leads > 0 && (
        <div className="mb-4 grid grid-cols-2 divide-x rounded-xl border bg-card md:grid-cols-3">
          <div className="px-4 py-3">
            <p className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">Lost leads</p>
            <p className="num font-display text-2xl text-destructive-foreground md:text-3xl">{count(state.totals.lost)}</p>
            <p className="text-xs text-muted-foreground">{params.get('q') ? 'Matching this search' : 'All time'}</p>
          </div>
          <div className="px-4 py-3">
            <p className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">Different numbers</p>
            <p className="num font-display text-2xl md:text-3xl">{count(state.totals.unique_leads)}</p>
            <p className="text-xs text-muted-foreground">Same customer counted once</p>
          </div>
          <div className="hidden px-4 py-3 md:block">
            <p className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">Quoted value lost</p>
            <p className="num font-display text-2xl md:text-3xl">{aed(state.totals.lost_value)}</p>
            <p className="text-xs text-muted-foreground">Where a price was given</p>
          </div>
        </div>
      )}

      {!lostTab && state.totals && state.totals.leads > 0 && (
        <div className="mb-4 grid grid-cols-2 divide-x rounded-xl border bg-card md:grid-cols-4 [&>*:nth-child(3)]:border-t md:[&>*:nth-child(3)]:border-t-0 [&>*:nth-child(4)]:border-t md:[&>*:nth-child(4)]:border-t-0">
          <div className="px-4 py-3">
            <p className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">Business won</p>
            <p className="num font-display text-2xl text-success-foreground md:text-3xl">{aed(state.totals.won_value)}</p>
            <p className="text-xs text-muted-foreground">{count(state.totals.won)} won lead{state.totals.won === 1 ? '' : 's'}</p>
          </div>
          <div className="px-4 py-3">
            <p className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">Still in play</p>
            <p className="num font-display text-2xl md:text-3xl">{aed(state.totals.open_value)}</p>
            <p className="text-xs text-muted-foreground">{count(state.totals.open)} pending · ticket value</p>
          </div>
          <div className="px-4 py-3">
            <p className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">Unique leads</p>
            <p className="num font-display text-2xl md:text-3xl">{count(state.totals.unique_leads)}</p>
            <p className="text-xs text-muted-foreground">Different businesses</p>
          </div>
          <div className="px-4 py-3">
            <p className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">Orders</p>
            <p className="num font-display text-2xl md:text-3xl">{count(state.totals.leads)}</p>
            <p className="text-xs text-muted-foreground">{filtered ? 'Matching this filter' : 'All time'}</p>
          </div>
        </div>
      )}

      <ErrorAlert className="mb-4">{state.error}</ErrorAlert>

      {!state.loading && view === 'table' && (
        <div className="hidden md:block">
          <LeadTable
            key={tab}
            mode={tab}
            leads={state.leads}
            onCreated={created}
            onUpdated={updated}
            followupDays={followupDays}
            hasMore={state.hasMore}
            onLoadMore={() => load(state.leads.length)}
          />
        </div>
      )}

      <div className={cn(view === 'table' && 'md:hidden')}>
      {state.loading ? (
        <LoadingBlock rows={5} />
      ) : state.leads.length === 0 ? (
        <Frame>
          <FramePanel>
            <Empty>
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <UsersRoundIcon />
                </EmptyMedia>
                <EmptyTitle className="font-display text-2xl font-normal">{filtered ? 'No leads match' : lostTab ? 'No lost leads logged' : 'No leads yet'}</EmptyTitle>
                <EmptyDescription>{filtered ? 'Try another search or filter.' : lostTab ? 'Add each lead that did not convert, with the reason.' : 'Log the first WhatsApp enquiry to get started.'}</EmptyDescription>
              </EmptyHeader>
              {!filtered && !lostTab && (
                <EmptyContent>
                  <Button className="h-10 rounded-xl" nativeButton={false} render={<Link to={logPath} />}>
                    <PlusIcon data-icon="inline-start" /> Log a lead
                  </Button>
                </EmptyContent>
              )}
            </Empty>
          </FramePanel>
        </Frame>
      ) : (
        <Frame>
          <FramePanel className="divide-y p-0">
            {state.leads.map((lead) => (
              <LeadRow key={lead.id} lead={lead} followupDays={followupDays} />
            ))}
          </FramePanel>
          {state.hasMore && (
            <Button variant="ghost" className="h-10 w-full rounded-xl" onClick={() => load(state.leads.length)}>
              Show more
            </Button>
          )}
        </Frame>
      )}
      </div>
    </div>
  );
}

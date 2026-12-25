import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowRight,
  BarChart3,
  BookOpen,
  CalendarClock,
  Check,
  ChevronDown,
  GitBranch,
  Layers,
  Menu,
  MessageSquareText,
  Scale,
  ShieldCheck,
  Sparkles,
  Users,
  X,
} from 'lucide-react';
import { BrandMark } from '../components/ui/BrandMark';
import { Button } from '../components/ui/Button';
import { plansApi } from '../services/endpoints';
import type { PlanDefinition } from '../types';

const FALLBACK_PLANS: PlanDefinition[] = [
  {
    id: 'FREE',
    name: 'Free',
    tagline: 'For student teams, side projects, and small groups getting organized.',
    monthlyPriceUSD: 0,
    annualPriceUSD: 0,
    limits: { maxWorkspaces: 1, maxMembersPerWorkspace: 5, maxActiveProjects: 3 },
    features: [
      '1 workspace',
      'Up to 5 team members',
      'Up to 3 active projects',
      'Core Kanban board & tasks',
      'Basic task comments',
      'Real-time updates',
    ],
  },
  {
    id: 'PRO',
    name: 'Pro',
    tagline: 'For startups and freelancers balancing parallel projects and deadlines.',
    monthlyPriceUSD: 12,
    annualPriceUSD: 9,
    limits: { maxWorkspaces: 5, maxMembersPerWorkspace: 20, maxActiveProjects: 15 },
    features: [
      'Up to 5 workspaces',
      'Up to 20 members per workspace',
      'Up to 15 active projects',
      'Smart Workload Balancer',
      'Async Daily Standups',
      'Task dependencies & blocker tracking',
      'Extended activity history',
    ],
    highlighted: true,
  },
  {
    id: 'TEAM',
    name: 'Team',
    tagline: 'For growing small businesses that need deeper visibility and controls.',
    monthlyPriceUSD: 24,
    annualPriceUSD: 19,
    limits: { maxWorkspaces: 20, maxMembersPerWorkspace: 100, maxActiveProjects: 100 },
    features: [
      'Up to 20 workspaces',
      'Up to 100 members per workspace',
      'Up to 100 active projects',
      'Advanced team analytics',
      'Expanded workspace controls',
      'Decision Log & deadline risk rules',
      'Priority support designation',
    ],
  },
];

const CORE_FEATURES = [
  {
    icon: Scale,
    title: 'Smart Workload Balancer',
    description:
      'Transparent, priority-weighted task scores highlight overloaded teammates early and suggest fair redistributions—never reassigning tasks automatically.',
  },
  {
    icon: AlertTriangle,
    title: 'Blocker Detection',
    description:
      'Require a clear reason whenever a task is blocked, track time stuck, notify project members, and keep a full resolution history.',
  },
  {
    icon: MessageSquareText,
    title: 'Async Daily Standups',
    description:
      'Replace repetitive status meetings with quick written check-ins covering completed work, next steps, and current blockers.',
  },
  {
    icon: GitBranch,
    title: 'Task Dependencies',
    description:
      'Map prerequisites between tasks with circular-dependency protection so downstream delays are visible before deadlines slip.',
  },
  {
    icon: CalendarClock,
    title: 'Deadline Risk Alerts',
    description:
      'Rule-based monitoring flags approaching due dates, stale tasks, overdue items, and blocked work so nothing slips through quietly.',
  },
  {
    icon: BookOpen,
    title: 'Team Decision Log',
    description:
      'Document important choices alongside related projects and revision history so your team stops re-debating settled decisions.',
  },
];

const FAQS = [
  {
    question: 'Who is SyncZone built for?',
    answer:
      'SyncZone is designed for student project teams, early-stage startups, freelance teams, and small businesses that want structured collaboration without enterprise clutter.',
  },
  {
    question: 'Does the Workload Balancer use AI to move tasks automatically?',
    answer:
      'No. Workload balancing uses transparent, rule-based priority weights on active tasks. Suggestions are recommendations only—tasks are never reassigned without your approval.',
  },
  {
    question: 'Is there a free plan with real functionality?',
    answer:
      'Yes. The Free plan gives you 1 workspace, up to 5 members, and up to 3 active projects with core task management and collaboration features.',
  },
  {
    question: 'Are paid subscriptions charged today?',
    answer:
      'During the initial release, paid billing is not live yet. You can explore plans and pricing now, and upgrade billing will be enabled once verified payment webhooks are configured.',
  },
  {
    question: 'How is our workspace data kept isolated and secure?',
    answer:
      'Every workspace enforces server-side membership checks, role-based permissions, hashed passwords, HttpOnly session cookies, strict input validation, and rate limiting.',
  },
];

export function LandingPage() {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [billingCycle, setBillingCycle] = useState<'monthly' | 'annual'>('annual');
  const [openFaq, setOpenFaq] = useState<number | null>(0);
  const [plans, setPlans] = useState<PlanDefinition[]>(FALLBACK_PLANS);

  useEffect(() => {
    let active = true;
    plansApi
      .list()
      .then((res) => {
        if (active && res.data.plans.length > 0) {
          setPlans(res.data.plans);
        }
      })
      .catch(() => {
        // Keep fallback metadata matching server/src/config/plans.ts
      });
    return () => {
      active = false;
    };
  }, []);

  return (
    <div className="min-h-screen bg-white text-slate-900">
      {/* Header */}
      <header className="sticky top-0 z-40 border-b border-slate-200/80 bg-white/95 backdrop-blur-sm">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-4 sm:px-6 lg:px-8">
          <Link to="/" className="flex items-center gap-2.5">
            <BrandMark />
            <span className="text-base font-semibold tracking-tight text-slate-900">SyncZone</span>
          </Link>

          <nav className="hidden items-center gap-8 text-sm font-medium text-slate-600 md:flex">
            <a href="#features" className="transition-colors hover:text-slate-900">
              Features
            </a>
            <a href="#how-it-works" className="transition-colors hover:text-slate-900">
              How it works
            </a>
            <a href="#pricing" className="transition-colors hover:text-slate-900">
              Pricing
            </a>
            <a href="#faq" className="transition-colors hover:text-slate-900">
              FAQ
            </a>
          </nav>

          <div className="hidden items-center gap-3 md:flex">
            <Link to="/login">
              <Button variant="ghost" size="sm">
                Log in
              </Button>
            </Link>
            <Link to="/register">
              <Button size="sm" rightIcon={<ArrowRight className="h-3.5 w-3.5" />}>
                Start for Free
              </Button>
            </Link>
          </div>

          <button
            type="button"
            className="rounded-lg p-2 text-slate-600 hover:bg-slate-100 md:hidden"
            onClick={() => setMobileMenuOpen((v) => !v)}
            aria-label="Toggle navigation menu"
          >
            {mobileMenuOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
          </button>
        </div>

        {mobileMenuOpen && (
          <div className="border-t border-slate-200 bg-white px-4 py-4 md:hidden">
            <div className="flex flex-col gap-3 text-sm font-medium text-slate-700">
              <a href="#features" onClick={() => setMobileMenuOpen(false)}>
                Features
              </a>
              <a href="#how-it-works" onClick={() => setMobileMenuOpen(false)}>
                How it works
              </a>
              <a href="#pricing" onClick={() => setMobileMenuOpen(false)}>
                Pricing
              </a>
              <a href="#faq" onClick={() => setMobileMenuOpen(false)}>
                FAQ
              </a>
              <hr className="my-1 border-slate-200" />
              <div className="flex flex-col gap-2">
                <Link to="/login" onClick={() => setMobileMenuOpen(false)}>
                  <Button variant="outline" fullWidth>
                    Log in
                  </Button>
                </Link>
                <Link to="/register" onClick={() => setMobileMenuOpen(false)}>
                  <Button fullWidth>Start for Free</Button>
                </Link>
              </div>
            </div>
          </div>
        )}
      </header>

      <main>
        {/* 1. Hero Section */}
        <section className="border-b border-slate-200/70 bg-slate-50/60">
          <div className="mx-auto max-w-6xl px-4 py-18 sm:px-6 sm:py-24 lg:px-8">
            <div className="mx-auto max-w-3xl text-center">
              <div className="mb-5 inline-flex items-center gap-2 rounded-full border border-slate-200 bg-white px-3 py-1 text-xs font-medium text-slate-600 shadow-xs">
                <Sparkles className="h-3.5 w-3.5 text-blue-600" />
                Keep your team aligned. Keep your work moving.
              </div>
              <h1 className="text-4xl font-bold tracking-tight text-slate-900 sm:text-5xl lg:text-[54px] lg:leading-[1.08]">
                Your team&apos;s work. Finally in sync.
              </h1>
              <p className="mx-auto mt-5 max-w-2xl text-base leading-relaxed text-slate-600 sm:text-lg">
                Plan projects, balance workloads and solve blockers together in one real-time
                workspace.
              </p>
              <div className="mt-8 flex flex-col items-center justify-center gap-3 sm:flex-row">
                <Link to="/register">
                  <Button size="lg" rightIcon={<ArrowRight className="h-4 w-4" />}>
                    Start for Free
                  </Button>
                </Link>
                <a href="#features">
                  <Button variant="outline" size="lg">
                    Explore Features
                  </Button>
                </a>
              </div>
              <p className="mt-4 text-xs text-slate-500">
                Free plan included · No credit card required · Built for focused teams
              </p>
            </div>

            {/* Clean architectural workspace preview (static structural illustration) */}
            <div className="mx-auto mt-14 max-w-4xl overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-elevated">
              <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50/80 px-4 py-3">
                <div className="flex items-center gap-2">
                  <span className="h-2.5 w-2.5 rounded-full bg-slate-300" />
                  <span className="h-2.5 w-2.5 rounded-full bg-slate-300" />
                  <span className="h-2.5 w-2.5 rounded-full bg-slate-300" />
                  <span className="ml-2 text-xs font-medium text-slate-500">
                    SyncZone Workspace · Product Launch
                  </span>
                </div>
                <span className="rounded-md border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-600">
                  Illustration
                </span>
              </div>
              <div className="grid gap-4 p-5 sm:grid-cols-3">
                <div className="rounded-xl border border-slate-200/80 bg-slate-50/70 p-4">
                  <div className="flex items-center justify-between text-xs font-semibold uppercase tracking-wide text-slate-500">
                    <span>Workload Signal</span>
                    <Scale className="h-4 w-4 text-blue-600" />
                  </div>
                  <p className="mt-3 text-sm font-semibold text-slate-900">
                    Balanced across 4 members
                  </p>
                  <div className="mt-3 space-y-2">
                    {[
                      { label: 'Alex', pts: '9 pts', width: 'w-4/5', bar: 'bg-amber-500' },
                      { label: 'Maya', pts: '4 pts', width: 'w-2/5', bar: 'bg-blue-600' },
                      { label: 'Devon', pts: '3 pts', width: 'w-1/3', bar: 'bg-emerald-500' },
                    ].map((row) => (
                      <div key={row.label} className="space-y-1">
                        <div className="flex justify-between text-[11px] text-slate-600">
                          <span>{row.label}</span>
                          <span className="font-medium">{row.pts}</span>
                        </div>
                        <div className="h-1.5 w-full rounded-full bg-slate-200">
                          <div className={`h-1.5 rounded-full ${row.width} ${row.bar}`} />
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="rounded-xl border border-slate-200/80 bg-slate-50/70 p-4">
                  <div className="flex items-center justify-between text-xs font-semibold uppercase tracking-wide text-slate-500">
                    <span>Active Blocker</span>
                    <AlertTriangle className="h-4 w-4 text-rose-600" />
                  </div>
                  <div className="mt-3 rounded-lg border border-rose-200 bg-rose-50/70 p-3">
                    <p className="text-xs font-semibold text-rose-800">API rate limit review</p>
                    <p className="mt-1 text-[11px] text-rose-700">
                      Waiting on backend config before final QA can run.
                    </p>
                  </div>
                  <p className="mt-3 text-[11px] text-slate-500">
                    Reported with clear reason & resolution trail.
                  </p>
                </div>

                <div className="rounded-xl border border-slate-200/80 bg-slate-50/70 p-4">
                  <div className="flex items-center justify-between text-xs font-semibold uppercase tracking-wide text-slate-500">
                    <span>Async Standup</span>
                    <MessageSquareText className="h-4 w-4 text-emerald-600" />
                  </div>
                  <div className="mt-3 space-y-2 text-[11px] text-slate-600">
                    <div className="rounded-lg border border-slate-200 bg-white p-2.5">
                      <p className="font-semibold text-slate-800">Done</p>
                      <p className="mt-0.5">Shipped auth middleware & tests</p>
                    </div>
                    <div className="rounded-lg border border-slate-200 bg-white p-2.5">
                      <p className="font-semibold text-slate-800">Next</p>
                      <p className="mt-0.5">Wire workspace invitations</p>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* 2. Product Explanation */}
        <section className="py-20">
          <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
            <div className="max-w-2xl">
              <p className="text-xs font-semibold uppercase tracking-wider text-blue-600">
                Why SyncZone
              </p>
              <h2 className="mt-2 text-3xl font-bold tracking-tight text-slate-900">
                Most task boards track work. SyncZone protects momentum.
              </h2>
              <p className="mt-4 text-base leading-relaxed text-slate-600">
                Small teams rarely miss deadlines because they lack another checklist. Projects slip
                because work piles up unevenly, status hides inside chat threads, and blockers go
                unnoticed until the final week.
              </p>
            </div>

            <div className="mt-10 grid gap-6 md:grid-cols-3">
              {[
                {
                  number: '01',
                  title: 'Uneven workload distribution',
                  description:
                    'See who is carrying heavy urgent tasks and who has capacity before burnout slows delivery.',
                },
                {
                  number: '02',
                  title: 'Communication gaps & extra meetings',
                  description:
                    'Run concise async daily standups and record team decisions where work already lives.',
                },
                {
                  number: '03',
                  title: 'Unnoticed blockers & dependencies',
                  description:
                    'Flag blocked work with required context and trace prerequisite tasks with transparent rules.',
                },
              ].map((item) => (
                <div
                  key={item.number}
                  className="rounded-xl border border-slate-200 bg-slate-50/50 p-6"
                >
                  <span className="text-xs font-semibold text-blue-600">{item.number}</span>
                  <h3 className="mt-2 text-base font-semibold text-slate-900">{item.title}</h3>
                  <p className="mt-2 text-sm leading-relaxed text-slate-600">{item.description}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* 3. Main Feature Highlights */}
        <section id="features" className="border-y border-slate-200/70 bg-slate-50/60 py-20">
          <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
            <div className="mx-auto max-w-2xl text-center">
              <p className="text-xs font-semibold uppercase tracking-wider text-blue-600">
                Features
              </p>
              <h2 className="mt-2 text-3xl font-bold tracking-tight text-slate-900">
                Built around real team coordination problems
              </h2>
              <p className="mt-3 text-base text-slate-600">
                Practical tools designed to keep projects predictable without heavy setup.
              </p>
            </div>

            <div className="mt-12 grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
              {CORE_FEATURES.map((feature) => {
                const Icon = feature.icon;
                return (
                  <div
                    key={feature.title}
                    className="rounded-xl border border-slate-200 bg-white p-6 shadow-card transition-colors hover:border-slate-300"
                  >
                    <div className="flex h-10 w-10 items-center justify-center rounded-lg border border-slate-200 bg-slate-50 text-blue-600">
                      <Icon className="h-5 w-5" />
                    </div>
                    <h3 className="mt-4 text-base font-semibold text-slate-900">{feature.title}</h3>
                    <p className="mt-2 text-sm leading-relaxed text-slate-600">
                      {feature.description}
                    </p>
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        {/* 4. How SyncZone Works */}
        <section id="how-it-works" className="py-20">
          <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
            <div className="max-w-2xl">
              <p className="text-xs font-semibold uppercase tracking-wider text-blue-600">
                How it works
              </p>
              <h2 className="mt-2 text-3xl font-bold tracking-tight text-slate-900">
                From sign-up to aligned delivery in minutes
              </h2>
            </div>

            <div className="mt-10 grid gap-6 md:grid-cols-4">
              {[
                {
                  step: 'Step 1',
                  title: 'Create your workspace',
                  desc: 'Set up an isolated space for your team with role-based permissions.',
                },
                {
                  step: 'Step 2',
                  title: 'Launch your first project',
                  desc: 'Define priorities, descriptions, and timelines in one structured view.',
                },
                {
                  step: 'Step 3',
                  title: 'Coordinate & share updates',
                  desc: 'Move tasks together, flag blockers early, and check in asynchronously.',
                },
                {
                  step: 'Step 4',
                  title: 'Balance & deliver on time',
                  desc: 'Spot workload skew and deadline risks before they delay milestones.',
                },
              ].map((item) => (
                <div key={item.step} className="rounded-xl border border-slate-200 bg-white p-5">
                  <span className="inline-block rounded-md bg-blue-50 px-2.5 py-1 text-xs font-semibold text-blue-700">
                    {item.step}
                  </span>
                  <h3 className="mt-3 text-sm font-semibold text-slate-900">{item.title}</h3>
                  <p className="mt-1.5 text-sm leading-relaxed text-slate-600">{item.desc}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* 5. Benefits for Teams */}
        <section className="border-y border-slate-200/70 bg-slate-50/60 py-20">
          <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
            <div className="grid gap-10 lg:grid-cols-2 lg:items-center">
              <div>
                <p className="text-xs font-semibold uppercase tracking-wider text-blue-600">
                  Built for focused teams
                </p>
                <h2 className="mt-2 text-3xl font-bold tracking-tight text-slate-900">
                  One calm workspace instead of scattered tools
                </h2>
                <p className="mt-4 text-base leading-relaxed text-slate-600">
                  Whether you are shipping a capstone project, launching an MVP, or delivering client
                  work, SyncZone adapts to your workflow while keeping data secure and organized.
                </p>
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                {[
                  {
                    icon: Users,
                    title: 'Student teams',
                    text: 'Make contributions visible and balance sprint tasks fairly.',
                  },
                  {
                    icon: Layers,
                    title: 'Small startups',
                    text: 'Ship faster with fewer status meetings and clear priorities.',
                  },
                  {
                    icon: BarChart3,
                    title: 'Freelance teams',
                    text: 'Keep client deliverables, dates, and decisions accountable.',
                  },
                  {
                    icon: ShieldCheck,
                    title: 'Remote businesses',
                    text: 'Collaborate asynchronously across time zones with confidence.',
                  },
                ].map((benefit) => {
                  const Icon = benefit.icon;
                  return (
                    <div
                      key={benefit.title}
                      className="rounded-xl border border-slate-200 bg-white p-5 shadow-card"
                    >
                      <Icon className="h-5 w-5 text-blue-600" />
                      <h3 className="mt-3 text-sm font-semibold text-slate-900">{benefit.title}</h3>
                      <p className="mt-1 text-sm text-slate-600">{benefit.text}</p>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </section>

        {/* 6. Pricing */}
        <section id="pricing" className="py-20">
          <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
            <div className="mx-auto max-w-2xl text-center">
              <p className="text-xs font-semibold uppercase tracking-wider text-blue-600">
                Pricing
              </p>
              <h2 className="mt-2 text-3xl font-bold tracking-tight text-slate-900">
                Simple plans that grow with your team
              </h2>
              <p className="mt-3 text-base text-slate-600">
                Start free with your first workspace. Paid checkout will launch once verified
                billing integration is enabled.
              </p>

              <div className="mt-6 inline-flex items-center rounded-lg border border-slate-200 bg-slate-100 p-1">
                <button
                  type="button"
                  onClick={() => setBillingCycle('monthly')}
                  className={`rounded-md px-3.5 py-1.5 text-xs font-semibold transition-colors ${
                    billingCycle === 'monthly'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Monthly
                </button>
                <button
                  type="button"
                  onClick={() => setBillingCycle('annual')}
                  className={`rounded-md px-3.5 py-1.5 text-xs font-semibold transition-colors ${
                    billingCycle === 'annual'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Annual (save ~20%)
                </button>
              </div>
            </div>

            <div className="mt-12 grid gap-6 lg:grid-cols-3">
              {plans.map((plan) => {
                const price =
                  billingCycle === 'annual' ? plan.annualPriceUSD : plan.monthlyPriceUSD;
                const isHighlighted = Boolean(plan.highlighted);
                return (
                  <div
                    key={plan.id}
                    className={[
                      'flex flex-col rounded-2xl border p-7',
                      isHighlighted
                        ? 'border-blue-600 bg-white shadow-elevated ring-1 ring-blue-600/20'
                        : 'border-slate-200 bg-white shadow-card',
                    ].join(' ')}
                  >
                    <div className="flex items-center justify-between">
                      <h3 className="text-lg font-semibold text-slate-900">{plan.name}</h3>
                      {isHighlighted && (
                        <span className="rounded-full bg-blue-50 px-2.5 py-0.5 text-xs font-semibold text-blue-700">
                          Recommended
                        </span>
                      )}
                    </div>
                    <p className="mt-2 min-h-[40px] text-sm text-slate-600">{plan.tagline}</p>

                    <div className="mt-6 flex items-baseline gap-1">
                      <span className="text-4xl font-bold tracking-tight text-slate-900">
                        ${price}
                      </span>
                      <span className="text-sm text-slate-500">
                        {price === 0 ? 'forever' : '/ user / month'}
                      </span>
                    </div>

                    <ul className="mt-6 flex-1 space-y-3 border-t border-slate-100 pt-6 text-sm text-slate-700">
                      {plan.features.map((feat) => (
                        <li key={feat} className="flex items-start gap-2.5">
                          <Check className="mt-0.5 h-4 w-4 shrink-0 text-blue-600" />
                          <span>{feat}</span>
                        </li>
                      ))}
                    </ul>

                    <div className="mt-8">
                      <Link to="/register" className="block">
                        <Button variant={isHighlighted ? 'primary' : 'outline'} fullWidth>
                          {price === 0 ? 'Start for Free' : `Get started on Free`}
                        </Button>
                      </Link>
                      {price > 0 && (
                        <p className="mt-2 text-center text-[11px] text-slate-500">
                          Paid billing activates in a future release
                        </p>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        {/* 7. FAQ */}
        <section id="faq" className="border-t border-slate-200/70 bg-slate-50/60 py-20">
          <div className="mx-auto max-w-3xl px-4 sm:px-6 lg:px-8">
            <div className="text-center">
              <p className="text-xs font-semibold uppercase tracking-wider text-blue-600">FAQ</p>
              <h2 className="mt-2 text-3xl font-bold tracking-tight text-slate-900">
                Frequently asked questions
              </h2>
            </div>

            <div className="mt-10 divide-y divide-slate-200 rounded-2xl border border-slate-200 bg-white">
              {FAQS.map((item, idx) => {
                const isOpen = openFaq === idx;
                return (
                  <div key={item.question}>
                    <button
                      type="button"
                      onClick={() => setOpenFaq(isOpen ? null : idx)}
                      aria-expanded={isOpen}
                      className="flex w-full items-center justify-between gap-4 px-6 py-4 text-left"
                    >
                      <span className="text-sm font-semibold text-slate-900">{item.question}</span>
                      <ChevronDown
                        className={`h-4 w-4 shrink-0 text-slate-500 transition-transform ${
                          isOpen ? 'rotate-180' : ''
                        }`}
                      />
                    </button>
                    {isOpen && (
                      <div className="px-6 pb-5 text-sm leading-relaxed text-slate-600">
                        {item.answer}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        {/* 8. Final CTA */}
        <section className="py-20">
          <div className="mx-auto max-w-5xl px-4 sm:px-6 lg:px-8">
            <div className="rounded-2xl border border-slate-200 bg-slate-900 px-6 py-14 text-center text-white sm:px-12">
              <h2 className="text-3xl font-bold tracking-tight">
                Ready to bring your team into sync?
              </h2>
              <p className="mx-auto mt-3 max-w-xl text-sm text-slate-300 sm:text-base">
                Create your workspace in under a minute and start organizing projects with clarity.
              </p>
              <div className="mt-8 flex flex-col items-center justify-center gap-3 sm:flex-row">
                <Link to="/register">
                  <Button size="lg" rightIcon={<ArrowRight className="h-4 w-4" />}>
                    Start for Free
                  </Button>
                </Link>
                <Link to="/login">
                  <Button
                    variant="ghost"
                    size="lg"
                    className="text-slate-200 hover:bg-white/10 hover:text-white"
                  >
                    Sign in to existing workspace
                  </Button>
                </Link>
              </div>
            </div>
          </div>
        </section>
      </main>

      {/* 9. Footer */}
      <footer className="border-t border-slate-200 bg-white">
        <div className="mx-auto flex max-w-6xl flex-col gap-6 px-4 py-10 sm:flex-row sm:items-center sm:justify-between sm:px-6 lg:px-8">
          <div className="flex items-center gap-2.5">
            <BrandMark size="sm" />
            <div>
              <p className="text-sm font-semibold text-slate-900">SyncZone</p>
              <p className="text-xs text-slate-500">
                Keep your team aligned. Keep your work moving.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-6 text-xs font-medium text-slate-600">
            <a href="#features" className="hover:text-slate-900">
              Features
            </a>
            <a href="#pricing" className="hover:text-slate-900">
              Pricing
            </a>
            <a href="#faq" className="hover:text-slate-900">
              FAQ
            </a>
            <Link to="/login" className="hover:text-slate-900">
              Log in
            </Link>
            <Link to="/register" className="hover:text-slate-900">
              Sign up
            </Link>
          </div>
        </div>
        <div className="border-t border-slate-100 py-4 text-center text-xs text-slate-400">
          © {new Date().getFullYear()} SyncZone. All rights reserved.
        </div>
      </footer>
    </div>
  );
}

import React, { useState, useEffect, useRef, useCallback } from 'react';
import { BookOpen, X, Search, Send, ChevronDown, Plus, Eye, Calendar, User, Info, Users, AlertCircle, Wrench, Shield, Building, FileText } from 'lucide-react';

// Hardcoded to ensure your frontend bypasses its own server and hits your backend directly
const API = 'http://localhost:5000';

const CATEGORY_CONFIG = {
    general:     { label: 'General',     icon: Info,        color: 'bg-blue-500',     light: 'bg-blue-50 text-blue-700',     dark: 'bg-blue-900/30 text-blue-300' },
    hr:          { label: 'HR',          icon: Users,       color: 'bg-purple-500',   light: 'bg-purple-50 text-purple-700', dark: 'bg-purple-900/30 text-purple-300' },
    it:          { label: 'IT',          icon: AlertCircle, color: 'bg-red-500',      light: 'bg-red-50 text-red-700',       dark: 'bg-red-900/30 text-red-300' },
    maintenance: { label: 'Maintenance', icon: Wrench,      color: 'bg-orange-500',   light: 'bg-orange-50 text-orange-700', dark: 'bg-orange-900/30 text-orange-300' },
    security:    { label: 'Security',    icon: Shield,      color: 'bg-emerald-500',  light: 'bg-emerald-50 text-emerald-700', dark: 'bg-emerald-900/30 text-emerald-300' },
    facility:    { label: 'Facility',    icon: Building,    color: 'bg-indigo-500',   light: 'bg-indigo-50 text-indigo-700', dark: 'bg-indigo-900/30 text-indigo-300' },
    policy:      { label: 'Policy',      icon: FileText,    color: 'bg-teal-500',     light: 'bg-teal-50 text-teal-700',    dark: 'bg-teal-900/30 text-teal-300' }
};

const formatDate = (dateStr) => {
    if (!dateStr) return '';
    return new Date(dateStr).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
};

function ComposeArticle({ isDark, user, onPublish }) {
    const [title, setTitle]       = useState('');
    const [content, setContent]   = useState('');
    const [category, setCategory] = useState('general');
    const [error, setError]       = useState('');
    const [sending, setSending]   = useState(false);

    const handlePublish = async () => {
        if (!title.trim() || !content.trim()) { setError('Title and content are required.'); return; }
        setSending(true);
        setError('');

        const author_name = user?.name || `${user?.firstName || ''} ${user?.lastName || ''}`.trim();
        const result = await onPublish({ title, content, category, tags: [], author_name });

        if (result?.error) { setError(result.error); setSending(false); }
        else { setTitle(''); setContent(''); setCategory('general'); setSending(false); }
    };

    return (
        <div className={`border p-4 rounded-xl space-y-3 ${isDark ? 'border-slate-800 bg-slate-900/50' : 'border-slate-200 bg-slate-50'}`}>
            <p className="text-xs font-semibold uppercase tracking-wider text-slate-400">Create Knowledge Base Article</p>
            {error && <p className="text-xs text-red-500 font-medium">{error}</p>}
            <input
                type="text" placeholder="Article Title" value={title} onChange={e => setTitle(e.target.value)}
                className={`w-full text-sm rounded-lg px-3 py-2 border focus:outline-none focus:ring-2 focus:ring-blue-500 ${isDark ? 'bg-slate-800 border-slate-700 text-white placeholder-slate-500' : 'bg-white border-slate-300 text-slate-900 placeholder-slate-400'}`}
            />
            <textarea
                rows={4} placeholder="Write technical content or guide details here..." value={content} onChange={e => setContent(e.target.value)}
                className={`w-full text-sm rounded-lg px-3 py-2 border focus:outline-none focus:ring-2 focus:ring-blue-500 resize-none ${isDark ? 'bg-slate-800 border-slate-700 text-white placeholder-slate-500' : 'bg-white border-slate-300 text-slate-900 placeholder-slate-400'}`}
            />
            <div className="flex gap-2">
                <div className="relative flex-1">
                    <select
                        value={category} onChange={e => setCategory(e.target.value)}
                        className={`w-full appearance-none text-sm rounded-lg px-3 py-2 border focus:outline-none focus:ring-2 focus:ring-blue-500 pr-8 ${isDark ? 'bg-slate-800 border-slate-700 text-white' : 'bg-white border-slate-300 text-slate-900'}`}
                    >
                        {Object.entries(CATEGORY_CONFIG).map(([key, val]) => (<option key={key} value={key}>{val.label}</option>))}
                    </select>
                    <ChevronDown className="absolute right-2 top-1/2 -translate-y-1/2 h-4 w-4 pointer-events-none text-slate-400" />
                </div>
                <button onClick={handlePublish} disabled={sending} className="flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold disabled:opacity-60 transition-colors">
                    <Send className="h-4 w-4" />
                    {sending ? 'Publishing...' : 'Publish'}
                </button>
            </div>
        </div>
    );
}

function ArticleCard({ a, isDark, onSelect }) {
    const cfg  = CATEGORY_CONFIG[a.category] || CATEGORY_CONFIG.general;
    const Icon = cfg.icon;

    return (
        <div onClick={() => onSelect(a)} className={`px-4 py-4 flex gap-4 transition-colors border-b cursor-pointer last:border-b-0 ${isDark ? 'border-slate-800/60 hover:bg-slate-800/30' : 'border-slate-100 hover:bg-slate-50'}`}>
            <div className={`mt-0.5 h-9 w-9 rounded-xl ${cfg.color} flex items-center justify-center shrink-0`}>
                <Icon className="h-5 w-5 text-white" />
            </div>
            <div className="flex-1 min-w-0">
                <h3 className={`text-sm font-semibold leading-snug ${isDark ? 'text-white' : 'text-slate-900'}`}>{a.title}</h3>
                <p className={`text-xs mt-1 line-clamp-2 leading-relaxed ${isDark ? 'text-slate-400' : 'text-slate-600'}`}>{a.content}</p>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 mt-2.5 text-[11px] text-slate-400">
                    <span className={`font-medium px-1.5 py-0.5 rounded-full ${isDark ? cfg.dark : cfg.light}`}>{cfg.label}</span>
                    <span className="flex items-center gap-1"><User className="h-3 w-3" /> {a.author_name || 'Staff'}</span>
                    <span className="flex items-center gap-1"><Calendar className="h-3 w-3" /> {formatDate(a.created_at)}</span>
                    <span className="flex items-center gap-1"><Eye className="h-3 w-3" /> {a.views || 0} views</span>
                </div>
            </div>
        </div>
    );
}

function ArticleViewModal({ article, isDark, onClose }) {
    if (!article) return null;
    const cfg = CATEGORY_CONFIG[article.category] || CATEGORY_CONFIG.general;

    return (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
            <div className={`w-full max-w-2xl rounded-2xl border flex flex-col max-h-[85vh] overflow-hidden shadow-2xl ${isDark ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-200'}`}>
                <div className={`flex items-center justify-between px-5 py-4 border-b ${isDark ? 'border-slate-800' : 'border-slate-200'}`}>
                    <span className={`text-xs font-semibold px-2 py-0.5 rounded-full ${isDark ? cfg.dark : cfg.light}`}>{cfg.label}</span>
                    <button onClick={onClose} className="p-1 rounded-lg text-slate-400 hover:text-slate-200">
                        <X className="h-5 w-5" />
                    </button>
                </div>
                <div className="flex-1 overflow-y-auto p-6 space-y-4">
                    <h2 className={`text-xl font-bold leading-snug ${isDark ? 'text-white' : 'text-slate-900'}`}>{article.title}</h2>
                    <div className="flex flex-wrap items-center gap-4 text-xs text-slate-400 border-b pb-3 border-dashed border-slate-700">
                        <span>By {article.author_name}</span>
                        <span>Published {formatDate(article.created_at)}</span>
                        <span>{article.views} Views</span>
                    </div>
                    <p className={`text-sm leading-relaxed whitespace-pre-wrap ${isDark ? 'text-slate-300' : 'text-slate-700'}`}>{article.content}</p>
                </div>
            </div>
        </div>
    );
}

export default function KnowledgeBase({ user, isDark }) {
    const [articles, setArticles]       = useState([]);
    const [loading, setLoading]         = useState(true);
    const [errorMessage, setErrorMessage] = useState(null);
    const [filter, setFilter]           = useState('all');
    const [searchQuery, setSearchQuery]   = useState('');
    const [showCompose, setShowCompose]   = useState(false);
    const [activeArticle, setActiveArticle] = useState(null);
    const pollingRef = useRef(null);

    const headers = {
        'Content-Type': 'application/json',
        'x-user-id': String(user?.id || ''),
        'x-org-id':  String(user?.orgId || 1),
        'x-role-code': String(user?.roleCode || ''),
    };

    const fetchArticles = useCallback(async () => {
        try {
            const url = new URL(`${API}/api/knowledge-base`);
            url.searchParams.append('category', filter);
            if (searchQuery.trim()) url.searchParams.append('search', searchQuery.trim());

            const res = await fetch(url.toString(), { headers });

            if (!res.ok) {
                const txt = await res.text();
                throw new Error(`Server status ${res.status}: ${txt.slice(0, 40)}`);
            }

            const data = await res.json();
            setArticles(data);
            setErrorMessage(null);
        } catch (e) {
            setErrorMessage(e.message || 'Failed connection to Knowledge Base API.');
        } finally {
            setLoading(false);
        }
    }, [filter, searchQuery]);

    useEffect(() => {
        fetchArticles();

        // Polling logic: Only loops if no error blocks the client
        pollingRef.current = setInterval(() => {
            if (!errorMessage) fetchArticles();
        }, 4000);

        return () => clearInterval(pollingRef.current);
    }, [fetchArticles, errorMessage]);

    const handlePublishArticle = async (form) => {
        try {
            const res = await fetch(`${API}/api/knowledge-base`, {
                method: 'POST',
                headers,
                body: JSON.stringify(form)
            });
            if (!res.ok) throw new Error();
            setShowCompose(false);
            fetchArticles();
            return {};
        } catch {
            return { error: 'Could not execute database write operations.' };
        }
    };

    return (
        <div className="space-y-6 max-w-5xl mx-auto p-4 transition-all">
            <div className="flex items-center justify-between flex-wrap gap-4">
                <div>
                    <h2 className={`text-2xl font-bold ${isDark ? 'text-white' : 'text-slate-900'}`}>Knowledge Base</h2>
                    <p className={`text-xs ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>{articles.length} articles available</p>
                </div>
                <button onClick={() => setShowCompose(p => !p)} className="flex items-center gap-1.5 text-sm font-semibold px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white transition-colors">
                    <Plus className="h-4 w-4" />
                    {showCompose ? 'Cancel' : 'New Article'}
                </button>
            </div>

            {showCompose && <ComposeArticle isDark={isDark} user={user} onPublish={handlePublishArticle} />}

            {errorMessage && (
                <div className="p-4 rounded-xl bg-red-500/10 border border-red-500/20 text-red-500 text-xs flex items-center justify-between">
                    <div className="flex items-center gap-2">
                        <AlertCircle className="h-4 w-4 shrink-0" />
                        <span>{errorMessage}</span>
                    </div>
                    <button onClick={() => setErrorMessage(null)}><X className="h-4 w-4" /></button>
                </div>
            )}

            <div className={`rounded-2xl border p-4 space-y-4 ${isDark ? 'border-slate-800 bg-slate-900/40' : 'border-slate-200 bg-white'}`}>
                <div className="relative">
                    <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
                    <input
                        type="text" placeholder="Search articles..." value={searchQuery} onChange={e => setSearchQuery(e.target.value)}
                        className={`w-full text-sm rounded-xl pl-9 pr-4 py-2 border focus:outline-none focus:ring-2 focus:ring-blue-500 ${isDark ? 'bg-slate-800/40 border-slate-700 text-white' : 'bg-white border-slate-200 text-slate-900'}`}
                    />
                </div>

                <div className="flex items-center gap-1 overflow-x-auto pb-1 no-scrollbar">
                    {[{ key: 'all', label: 'All' }, ...Object.entries(CATEGORY_CONFIG).map(([key, v]) => ({ key, label: v.label }))].map(({ key, label }) => (
                        <button key={key} onClick={() => setFilter(key)}
                                className={`shrink-0 text-xs font-medium px-3 py-1.5 rounded-full transition-colors ${filter === key ? 'bg-blue-600 text-white' : isDark ? 'text-slate-400 hover:text-white hover:bg-slate-800' : 'text-slate-500 hover:text-slate-900 hover:bg-slate-100'}`}>
                            {label}
                        </button>
                    ))}
                </div>

                {loading ? (
                    <div className="py-12 flex justify-center">
                        <div className="h-5 w-5 rounded-full border-2 border-blue-500 border-t-transparent animate-spin" />
                    </div>
                ) : articles.length === 0 ? (
                    <div className="py-12 flex flex-col items-center text-slate-500 text-xs">
                        <BookOpen className="h-8 w-8 mb-2 opacity-40" />
                        <span>No documentation resources found.</span>
                    </div>
                ) : (
                    <div className="divide-y divide-slate-100 dark:divide-slate-800/60">
                        {articles.map(article => (
                            <ArticleCard key={article.id} a={article} isDark={isDark} onSelect={setActiveArticle} />
                        ))}
                    </div>
                )}
            </div>

            <ArticleViewModal article={activeArticle} isDark={isDark} onClose={() => setActiveArticle(null)} />
        </div>
    );
}
export function totalTokens({ input, output }) {
    return input === null || output === null ? null : input + output;
}

export function repositoryKey(repository) {
    return repository === null ? "none" : `repo:${repository.toLowerCase()}`;
}

export function filterRecentSessions(sessions, { query, repository }) {
    const text = query.trim().toLowerCase();
    return sessions.filter((session) =>
        (!repository || repositoryKey(session.repository) === repository)
        && (!text || session.name.toLowerCase().includes(text)
            || session.repository?.toLowerCase().includes(text))
    );
}

export function sortRecentSessions(sessions, order) {
    const value = order === "tokens" ? totalTokens
        : order === "credits" ? (session) => session.aiCredits
            : null;
    if (!value) return sessions; // The source already orders sessions newest first.
    return sessions.toSorted((a, b) => (value(b) ?? -1) - (value(a) ?? -1));
}

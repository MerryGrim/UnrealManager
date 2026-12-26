import type {VaultPackage} from '../Vault';
import type {FabItem} from '../EpicLibrary';
import {engineVersion,materialVersions} from './materialVersions';

export function updateChoices(local:VaultPackage,item:FabItem) {
 const engines=new Set(local.engines.map(engineVersion));
 const choices=materialVersions(item.versions).filter(v=>engines.has(v.engine));
 const exact=choices.find(v=>v.artifactId===local.artifactId&&v.engine===local.selectedEngine);
 const artifacts=new Set(choices.map(v=>v.artifactId));
 return {choices,defaultKey:exact?.key||(artifacts.size===1?choices[0]?.key:'')||''};
}

type Options = ReturnType<typeof updateChoices>;
export type UpdateTarget = {
    group: string;
    key: string;
    local: VaultPackage;
    item?: FabItem;
    options: Options;
    engine?: string;
    from?: string;
    older?: string;
    installedEngine?: boolean;
};

export const supportsVersion = (p: VaultPackage, version: string) => p.engines.some(v => engineVersion(v) === version);
export const sameMaterial = (a: VaultPackage, b: VaultPackage) => !!a.assetId && a.assetId === b.assetId &&
    a.kind === b.kind && a.id !== b.id && a.engines.some(e => supportsVersion(b, engineVersion(e)));

const newestFirst = (a: string, b: string) => b.localeCompare(a, 'en', {numeric: true});
const branch = (v: string) => v.split('.').slice(0,2).join('.');

// A Fab artifact can target several engines. Check each branch once, independent
// of how many archived builds the user has kept for that plugin.
export function pluginTargets(packages: VaultPackage[], item: FabItem, installed: Set<string>) {
    const group = 'plugin:' + item.id;
    const localVersions = [...new Set(packages.flatMap(p => p.engines.map(engineVersion)))]
        .filter(v => /^\d+\.\d+(?:\.\d+)?$/.test(v)).sort(newestFirst);
    const byEngine = new Map<string, Options['choices']>();
    for (const v of materialVersions(item.versions)) {
        if (!v.artifactId) continue;
        const list = byEngine.get(v.engine) || [];
        list.push(v);
        byEngine.set(v.engine, list);
    }
    const targets: UpdateTarget[] = [];
    for (const [engine, choices] of byEngine) {
        const present = localVersions.includes(engine);
        const older = localVersions.find(v => newestFirst(branch(engine), branch(v)) < 0);
        // Offer missing intermediate releases only when that UE is installed.
        if (!present && (!older || (older !== localVersions[0] && !installed.has(engine)))) continue;
        const candidates = packages.filter(p => supportsVersion(p, present ? engine : older!));
        const exact = choices.filter(v => candidates.some(p => p.artifactId === v.artifactId));
        const preferred = choices.length === 1 ? choices[0] : present && exact.length === 1 ? exact[0] : undefined;
        const local = candidates.find(p => p.artifactId === preferred?.artifactId) || candidates[0];
        targets.push({group, key: group + ':' + engine, local, item, engine, older,
            from: present ? undefined : older, installedEngine: installed.has(engine),
            options: {choices, defaultKey: preferred?.key || ''}});
    }
    return targets.sort((a,b) => Number(b.installedEngine) - Number(a.installedEngine) ||
        Number(!!b.from) - Number(!!a.from) || newestFirst(a.engine!, b.engine!));
}

export function updateTargets(items: VaultPackage[], library: FabItem[], installed: Set<string>) {
    const catalogue = new Map(library.map(item => [item.id, item]));
    const plugins = new Map<string, VaultPackage[]>();
    const targets: UpdateTarget[] = [];
    for (const local of items) {
        if (local.kind === 'Plugin' && local.assetId) {
            const list = plugins.get(local.assetId) || [];
            list.push(local);
            plugins.set(local.assetId, list);
        } else {
            const item = local.assetId ? catalogue.get(local.assetId) : undefined;
            targets.push({group: local.id, key: local.id, local, item,
                options: item ? updateChoices(local, item) : {choices: [], defaultKey: ''}});
        }
    }
    for (const [id, packages] of plugins) {
        const item = catalogue.get(id);
        const options = item ? pluginTargets(packages, item, installed) : [];
        if (options.length) targets.push(...options);
        else targets.push({group: 'plugin:' + id, key: 'plugin:' + id, local: packages[0], item,
            options: {choices: [], defaultKey: ''}});
    }
    return targets;
}

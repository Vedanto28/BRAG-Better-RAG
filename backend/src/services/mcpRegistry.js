import internalMcpProvider from './internalMcpProvider.js';
import stubExternalMcpProvider from './stubExternalMcpProvider.js';
import gitHubMcpProvider from './gitHubMcpProvider.js';
import chromeDevToolsMcpProvider from './chromeDevToolsMcpProvider.js';
import context7McpProvider from './context7McpProvider.js';
import { planCapabilities } from './capabilityPlanner.js';

export class McpCapabilityRegistry {
  constructor(providers,{privacy=false}={}) {
    this.privacy=privacy;
    this.providers = [];
    this.toolToProvider = new Map();
    if(providers){this.providers=[...providers];return;}

    // Automatically register default providers
    this.registerProvider(internalMcpProvider);
    this.registerProvider(stubExternalMcpProvider);
    this.registerProvider(gitHubMcpProvider);
    this.registerProvider(chromeDevToolsMcpProvider);
    this.registerProvider(context7McpProvider);
  }

  forkForRequest(){return new McpCapabilityRegistry(this.providers,{privacy:this.privacy});}

  registerProvider(provider) {
    if (!provider || !provider.name) {
      throw new Error("Invalid provider: name is required.");
    }
    this.providers.push(provider);
  }

  async getToolsForMode(mode, query = "") {
    this.toolToProvider.clear();
    const tools = [];
    const exposedProviders = [];

    const plan = planCapabilities(query);
    console.log(`[CapabilityPlanner] Query: "${this.privacy?'[request-scoped question]':query}" -> Plan:`, JSON.stringify(plan));

    for (const p of this.providers) {
      let available = false;
      try {
        available = await p.isAvailable();
      } catch (err) {
        console.warn(`[McpRegistry] Provider ${p.name} threw during isAvailable() check. Treating as unavailable (fail closed).`, err.message || err);
        available = false;
      }
      if (!available) continue;

      let relevant = false;
      try {
        relevant = await p.isRelevantForMode(mode, query) || this.isRelevantForCapabilities(p, plan);
      } catch (err) {
        console.warn(`[McpRegistry] Provider ${p.name} threw during relevance check. Treating as not relevant.`, err.message || err);
        relevant = false;
      }
      if (!relevant) continue;
      
      if (!exposedProviders.includes(p.name)) {
        exposedProviders.push(p.name);
      }

      try {
        await p.lazyConnect();
        const providerTools = await p.listTools(mode);
        if (Array.isArray(providerTools)) {
          for (const t of providerTools) {
            tools.push(t);
            this.toolToProvider.set(t.name, p);
          }
        }
      } catch (err) {
        console.warn(`[McpRegistry] Provider ${p.name} failed during lazyConnect/listTools for mode ${mode}. Skipping provider tools.`, err.message || err);
      }
    }

    // Mutual exclusion check: only one active provider per category is allowed (excluding 'internal' or 'unknown')
    const activeProviders = Array.from(new Set(this.toolToProvider.values()));
    const categories = {};
    for (const p of activeProviders) {
      const cat = p.category || "unknown";
      if (cat !== "internal" && cat !== "unknown") {
        if (categories[cat]) {
          throw new Error(`Registry configuration error: Both ${categories[cat].name} and ${p.name} providers cannot be active simultaneously (category: "${cat}").`);
        }
        categories[cat] = p;
      }
    }

    return { tools, exposedProviders };
  }

  isRelevantForCapabilities(provider, plan) {
    if (!plan) return false;

    if (provider.name === "internal") {
      return plan.requiresRepository || plan.requiresGit || plan.requiresDebuggingRag || plan.requiresDocumentation;
    }

    if (provider.name === "github" || provider.name === "stub_external") {
      return plan.requiresRepository || plan.requiresGit;
    }

    if (provider.name === "chrome-devtools") {
      return plan.requiresRuntime;
    }

    if (provider.name === "context7") {
      return plan.requiresDocumentation;
    }

    return false;
  }

  getProviderForTool(toolName) {
    return this.toolToProvider.get(toolName);
  }

  async callTool({ name, arguments: args, signal }) {
    let provider = this.toolToProvider.get(name);
    if (!provider) {
      // Fallback check: if toolToProvider mapping was cleared or tool requested without mode listing
      for (const p of this.providers) {
        let available = false;
        try { available = await p.isAvailable(); } catch (e) {}
        if (available && typeof p.listTools === 'function') {
          try {
            const list = await p.listTools("*");
            if (list && list.some(t => t.name === name)) {
              provider = p;
              this.toolToProvider.set(name, p);
              break;
            }
          } catch (e) {}
        }
      }
    }

    if (!provider) {
      throw new Error(`Tool ${name} is not registered or available.`);
    }

    const toolResult = await provider.callTool({ name, arguments: args, signal });
    return {
      toolResult,
      provider
    };
  }

  async resetAll() {
    console.log("[McpRegistry] Resetting all capability providers.");
    for (const p of this.providers) {
      if (typeof p.reset === 'function') {
        try {
          await p.reset();
        } catch (err) {
          console.warn(`[McpRegistry] Error resetting provider ${p.name}:`, err.message || err);
        }
      }
    }
    this.toolToProvider.clear();
  }
}

export default new McpCapabilityRegistry();

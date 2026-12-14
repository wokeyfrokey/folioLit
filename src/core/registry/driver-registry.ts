import type { AssetDriver } from "../ports/asset-driver.port";
import type { DialectDriver } from "../ports/dialect-driver.port";
import type { RealtimeDriver } from "../ports/realtime-driver.port";
import type { RepositoryDriver } from "../ports/repository-driver.port";

export class DriverNotFoundError extends Error {
  constructor(kind: string, id?: string) {
    super(
      id
        ? `${kind} driver "${id}" is not registered.`
        : `No active ${kind} driver is registered.`
    );
    this.name = "DriverNotFoundError";
  }
}

/**
 * Runtime registry for pluggable Dialect, Repository, Realtime, and Asset drivers.
 * Keeps src/core/ and src/studio/ completely decoupled from concrete implementations.
 */
export class DriverRegistry {
  private readonly dialects = new Map<string, DialectDriver>();
  private readonly repositories = new Map<string, RepositoryDriver>();
  private readonly realtimes = new Map<string, RealtimeDriver>();
  private readonly assets = new Map<string, AssetDriver>();

  private activeDialectId: string | null = null;
  private activeRepositoryId: string | null = null;
  private activeRealtimeId: string | null = null;
  private activeAssetId: string | null = null;

  registerDialect(driver: DialectDriver, setActive = false): void {
    this.dialects.set(driver.id, driver);
    if (setActive || this.activeDialectId === null) {
      this.activeDialectId = driver.id;
    }
  }

  detectDialect(filePaths: readonly string[]): DialectDriver | null {
    for (const driver of this.dialects.values()) {
      if (driver.detectInRepo(filePaths)) {
        this.activeDialectId = driver.id;
        return driver;
      }
    }
    return null;
  }

  setActiveDialect(id: string): void {
    if (!this.dialects.has(id)) {
      throw new DriverNotFoundError("Dialect", id);
    }
    this.activeDialectId = id;
  }

  getActiveDialect(): DialectDriver {
    if (!this.activeDialectId) {
      throw new DriverNotFoundError("Dialect");
    }
    const driver = this.dialects.get(this.activeDialectId);
    if (!driver) {
      throw new DriverNotFoundError("Dialect", this.activeDialectId);
    }
    return driver;
  }

  registerRepository(driver: RepositoryDriver, setActive = false): void {
    this.repositories.set(driver.id, driver);
    if (setActive || this.activeRepositoryId === null) {
      this.activeRepositoryId = driver.id;
    }
  }

  setActiveRepository(id: string): void {
    if (!this.repositories.has(id)) {
      throw new DriverNotFoundError("Repository", id);
    }
    this.activeRepositoryId = id;
  }

  getActiveRepository(): RepositoryDriver {
    if (!this.activeRepositoryId) {
      throw new DriverNotFoundError("Repository");
    }
    const driver = this.repositories.get(this.activeRepositoryId);
    if (!driver) {
      throw new DriverNotFoundError("Repository", this.activeRepositoryId);
    }
    return driver;
  }

  registerRealtime(driver: RealtimeDriver, setActive = false): void {
    this.realtimes.set(driver.id, driver);
    if (setActive || this.activeRealtimeId === null) {
      this.activeRealtimeId = driver.id;
    }
  }

  setActiveRealtime(id: string): void {
    if (!this.realtimes.has(id)) {
      throw new DriverNotFoundError("Realtime", id);
    }
    this.activeRealtimeId = id;
  }

  getActiveRealtime(): RealtimeDriver {
    if (!this.activeRealtimeId) {
      throw new DriverNotFoundError("Realtime");
    }
    const driver = this.realtimes.get(this.activeRealtimeId);
    if (!driver) {
      throw new DriverNotFoundError("Realtime", this.activeRealtimeId);
    }
    return driver;
  }

  registerAsset(driver: AssetDriver, setActive = false): void {
    this.assets.set(driver.id, driver);
    if (setActive || this.activeAssetId === null) {
      this.activeAssetId = driver.id;
    }
  }

  setActiveAsset(id: string): void {
    if (!this.assets.has(id)) {
      throw new DriverNotFoundError("Asset", id);
    }
    this.activeAssetId = id;
  }

  getActiveAsset(): AssetDriver {
    if (!this.activeAssetId) {
      throw new DriverNotFoundError("Asset");
    }
    const driver = this.assets.get(this.activeAssetId);
    if (!driver) {
      throw new DriverNotFoundError("Asset", this.activeAssetId);
    }
    return driver;
  }

  listRegisteredDrivers(): {
    dialects: string[];
    repositories: string[];
    realtimes: string[];
    assets: string[];
  } {
    return {
      dialects: Array.from(this.dialects.keys()),
      repositories: Array.from(this.repositories.keys()),
      realtimes: Array.from(this.realtimes.keys()),
      assets: Array.from(this.assets.keys()),
    };
  }
}

export const driverRegistry = new DriverRegistry();

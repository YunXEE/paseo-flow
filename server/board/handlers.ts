import type { PluginServerContext, PluginSettings } from "@getpaseo/plugin/server";
import {
  boardGetRpc,
  boardHistoryRpc,
  boardImportRpc,
  boardRestoreRpc,
  boardSaveRpc,
  boardSettingsDefinition,
  boardTurnsRpc,
} from "../../shared/board";
import {
  importWorkspaces,
  loadSnapshot,
  readHistory,
  restoreBoard,
  saveSnapshot,
} from "./store";
import { readTurns } from "./turns";

async function readSettings(
  settings: PluginSettings<typeof boardSettingsDefinition.schema>,
) {
  const state = await settings.read();
  if (state.status !== "ready") {
    throw new Error(
      state.status === "invalid"
        ? `System board settings are invalid: ${state.error}`
        : "System board settings are unavailable",
    );
  }
  return state.values;
}

export function registerHandlers(
  server: PluginServerContext,
  settings: PluginSettings<typeof boardSettingsDefinition.schema>,
): void {
  server.handle(boardGetRpc, async (_input, { paseo }) => {
    return loadSnapshot(paseo, await readSettings(settings));
  });

  server.handle(boardSaveRpc, async (input, { paseo }) => {
    return saveSnapshot(paseo, await readSettings(settings), input);
  });

  server.handle(boardImportRpc, async (input, { paseo }) => {
    return importWorkspaces(paseo, await readSettings(settings), input);
  });

  server.handle(boardHistoryRpc, async (input) => {
    return readHistory(await readSettings(settings), input.limit);
  });

  server.handle(boardTurnsRpc, async (input, { paseo }) => {
    return readTurns(paseo, input.agentIds, input.limit);
  });

  server.handle(boardRestoreRpc, async (input, { paseo }) => {
    return restoreBoard(paseo, await readSettings(settings), input);
  });
}

/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// ⚠ フォーク: 招待は 1 本ずつ・期限付きに限る (#470)。上流の取り込みで巻き戻ったら気づけるように置く

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { InviteCodeEntityService } from '@/core/entities/InviteCodeEntityService.js';
import type { IdService } from '@/core/IdService.js';
import type { ModerationLogService } from '@/core/ModerationLogService.js';
import type { RoleService } from '@/core/RoleService.js';
import type { MiLocalUser } from '@/models/User.js';
import type { RegistrationTicketsRepository } from '@/models/_.js';
import AdminInviteCreateEndpoint from '@/server/api/endpoints/admin/invite/create.js';
import InviteCreateEndpoint from '@/server/api/endpoints/invite/create.js';

const NOW = new Date('2026-12-27T00:00:00.000Z');
const WEEK = 1000 * 60 * 60 * 24 * 7;
const me = { id: 'moderator' } as MiLocalUser;

describe('招待の作成', () => {
	const insertOne = vi.fn(async (ticket: { expiresAt: Date | null }) => ticket);
	const repository = { insertOne } as unknown as RegistrationTicketsRepository;
	const inviteCodeEntityService = {
		pack: vi.fn(async (ticket: unknown) => ticket),
		packMany: vi.fn(async (tickets: unknown) => tickets),
	} as unknown as InviteCodeEntityService;
	const idService = { gen: () => 'id' } as unknown as IdService;

	beforeEach(() => {
		vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
		insertOne.mockClear();
	});

	afterEach(() => {
		vi.useRealTimers();
	});

	describe('admin/invite/create', () => {
		const endpoint = new AdminInviteCreateEndpoint(
			repository, inviteCodeEntityService, idService, { log: vi.fn() } as unknown as ModerationLogService,
		);
		const exec = (params: unknown) => endpoint.exec(params as Parameters<typeof endpoint.exec>[0], me, null);

		test('期限付きの招待を 1 本作る', async () => {
			const expiresAt = new Date(NOW.getTime() + WEEK);
			await exec({ expiresAt: expiresAt.toISOString() });
			expect(insertOne).toHaveBeenCalledTimes(1);
			expect(insertOne.mock.calls[0][0].expiresAt).toEqual(expiresAt);
		});

		test.each([
			['期限なし', {}, 'INVALID_PARAM'],
			['期限が null', { expiresAt: null }, 'INVALID_PARAM'],
			['2 本以上', { expiresAt: '2027-01-01T00:00:00.000Z', count: 2 }, 'INVALID_PARAM'],
			['日時でない', { expiresAt: '' }, 'INVALID_DATE_TIME'],
			['過去', { expiresAt: '2026-12-26T00:00:00.000Z' }, 'EXPIRATION_IN_PAST'],
		])('%s は拒む', async (_, params, code) => {
			await expect(exec(params)).rejects.toMatchObject({ code });
			expect(insertOne).not.toHaveBeenCalled();
		});
	});

	describe('invite/create', () => {
		test.each([
			['ポリシーが 0 なら 1 週間', 0, WEEK],
			['ポリシーがあればその期限', 30, 1000 * 60 * 30],
		])('%s', async (_, inviteExpirationTime, expected) => {
			const roleService = {
				getUserPolicies: async () => ({ inviteLimit: 0, inviteLimitCycle: 0, inviteExpirationTime }),
			} as unknown as RoleService;
			const endpoint = new InviteCreateEndpoint(repository, inviteCodeEntityService, idService, roleService);
			await endpoint.exec({}, me, null);
			expect(insertOne.mock.calls[0][0].expiresAt).toEqual(new Date(NOW.getTime() + expected));
		});
	});
});

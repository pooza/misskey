/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// フォーク独自 (pooza/misskey#472): リストのストリーミングで、メンバー一覧の取得に失敗したら間を置いて取り直す

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { mockDeep } from 'vitest-mock-extended';
import type { UserListMembershipsRepository, UserListsRepository } from '@/models/_.js';
import type { NoteEntityService } from '@/core/entities/NoteEntityService.js';
import type { NoteStreamingHidingService } from '@/server/api/stream/NoteStreamingHidingService.js';
import type { ChannelRequest } from '@/server/api/stream/channel.js';
import { UserListChannel } from '@/server/api/stream/channels/user-list.js';

describe('UserListChannel のメンバー一覧の再取得', () => {
	let lists: ReturnType<typeof mockDeep<UserListsRepository>>;
	let memberships: ReturnType<typeof mockDeep<UserListMembershipsRepository>>;
	let channel: UserListChannel;

	const membersOf = (c: UserListChannel) => (c as unknown as { membershipsMap: Record<string, unknown> }).membershipsMap;

	beforeEach(() => {
		vi.useFakeTimers();
		lists = mockDeep<UserListsRepository>();
		memberships = mockDeep<UserListMembershipsRepository>();
		lists.exists.mockResolvedValue(true);
		const request = {
			id: 'ch',
			connection: {
				user: { id: 'me' },
				subscriber: { on: vi.fn(), off: vi.fn() },
			},
		} as unknown as ChannelRequest;
		channel = new UserListChannel(lists, memberships, request, mockDeep<NoteEntityService>(), mockDeep<NoteStreamingHidingService>());
	});

	afterEach(() => {
		channel.dispose();
		vi.useRealTimers();
	});

	test('取得に失敗しても、間を置いて取り直す', async () => {
		memberships.find
			.mockRejectedValueOnce(new Error('temporary'))
			.mockResolvedValueOnce([{ userId: 'member', withReplies: false }] as never);

		await channel.init({ listId: 'list' });
		await vi.advanceTimersByTimeAsync(0);
		expect(membersOf(channel)).toEqual({});

		await vi.advanceTimersByTimeAsync(5000);
		expect(memberships.find).toHaveBeenCalledTimes(2);
		expect(membersOf(channel)).toEqual({ member: { withReplies: false } });
	});

	test('失敗が続くと、間隔を倍にしていく', async () => {
		memberships.find.mockRejectedValue(new Error('down'));

		await channel.init({ listId: 'list' });
		await vi.advanceTimersByTimeAsync(5000);
		expect(memberships.find).toHaveBeenCalledTimes(2);
		await vi.advanceTimersByTimeAsync(9999);
		expect(memberships.find).toHaveBeenCalledTimes(2);
		await vi.advanceTimersByTimeAsync(1);
		expect(memberships.find).toHaveBeenCalledTimes(3);
	});

	test('切断したら、もう取り直さない', async () => {
		memberships.find.mockRejectedValue(new Error('down'));

		await channel.init({ listId: 'list' });
		await vi.advanceTimersByTimeAsync(0);
		channel.dispose();
		await vi.advanceTimersByTimeAsync(1000 * 60 * 10);
		expect(memberships.find).toHaveBeenCalledTimes(1);
	});
});

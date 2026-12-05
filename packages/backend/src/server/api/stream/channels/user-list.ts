/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Injectable, Scope } from '@nestjs/common';
import type { MiUserListMembership, UserListMembershipsRepository, UserListsRepository } from '@/models/_.js';
import type { Packed } from '@/misc/json-schema.js';
import type { GlobalEvents } from '@/core/GlobalEventService.js';
import { NoteEntityService } from '@/core/entities/NoteEntityService.js';
import { NoteStreamingHidingService } from '../NoteStreamingHidingService.js';
import { DI } from '@/di-symbols.js';
import { bindThis } from '@/decorators.js';
import { isRenotePacked, isQuotePacked } from '@/misc/is-renote.js';
import type { JsonObject } from '@/misc/json-value.js';
import Channel, { type ChannelRequest } from '../channel.js';
import { REQUEST } from '@nestjs/core';

// フォーク独自 (pooza/misskey#472): メンバー一覧の取得に失敗したときの再試行の間隔
const LIST_USERS_RETRY_INITIAL_MS = 1000 * 5;
const LIST_USERS_RETRY_MAX_MS = 1000 * 60 * 5;

@Injectable({ scope: Scope.TRANSIENT })
export class UserListChannel extends Channel {
	public readonly chName = 'userList';
	public static shouldShare = false;
	public static requireCredential = false as const;
	private listId: string;
	private membershipsMap: Record<string, Pick<MiUserListMembership, 'withReplies'> | undefined> = {};
	private listUsersFetchCount = 0;
	private isListDeleted = false;
	private isDisposed = false;
	private listUsersRetryTimer: NodeJS.Timeout | null = null;
	private listUsersRetryDelay = LIST_USERS_RETRY_INITIAL_MS;
	private withFiles: boolean;
	private withRenotes: boolean;

	constructor(
		@Inject(DI.userListsRepository)
		private userListsRepository: UserListsRepository,

		@Inject(DI.userListMembershipsRepository)
		private userListMembershipsRepository: UserListMembershipsRepository,

		@Inject(REQUEST)
		request: ChannelRequest,

		private noteEntityService: NoteEntityService,
		private noteStreamingHidingService: NoteStreamingHidingService,
	) {
		super(request);
		//this.updateListUsers = this.updateListUsers.bind(this);
		//this.onNote = this.onNote.bind(this);
	}

	@bindThis
	public async init(params: JsonObject): Promise<boolean> {
		if (typeof params.listId !== 'string') return false;
		this.listId = params.listId;
		this.withFiles = !!(params.withFiles ?? false);
		this.withRenotes = !!(params.withRenotes ?? true);

		// Check existence and owner
		const listExist = await this.userListsRepository.exists({
			where: {
				id: this.listId,
				userId: this.user!.id,
			},
		});
		if (!listExist) return false;

		// Subscribe stream
		this.subscriber.on(`userListStream:${this.listId}`, this.onListEvent);

		this.subscriber.on('notesStream', this.onNote);

		// 初回。以降はイベントを受けたときだけ読み直す
		this.updateListUsers();

		return true;
	}

	@bindThis
	private onListEvent(data: GlobalEvents['userList']['payload']) {
		if (data.type === 'internalListDeleted') {
			// リストが削除されたら、以降のノートを配信しない
			this.isListDeleted = true;
			this.listUsersFetchCount++;
			this.clearListUsersRetry();
			this.membershipsMap = {};
			return;
		}

		// 所属の読み直しは、メンバーシップの変更時に必ず発行される internalMembershipUpdated だけをきっかけにする
		if (data.type === 'internalMembershipUpdated') {
			this.updateListUsers();
			return;
		}

		// クライアントに転送するのはメンバーの追加・削除のみ
		if (data.type === 'userAdded' || data.type === 'userRemoved') {
			this.send(data);
		}
	}

	@bindThis
	private async updateListUsers() {
		const fetchCount = ++this.listUsersFetchCount;
		// 予定していた再試行は、この読み込みで置き換える
		this.clearListUsersRetry();

		let memberships: Pick<MiUserListMembership, 'userId' | 'withReplies'>[];
		try {
			memberships = await this.userListMembershipsRepository.find({
				where: {
					userListId: this.listId,
				},
				select: { userId: true, withReplies: true },
			});
		} catch {
			// フォーク独自 (pooza/misskey#472): 一時的な失敗で一覧が空や古いまま残らないよう、間を置いて取り直す。
			// 上流はイベントを受けたときにしか読み直さないので、失敗するとそのまま止まる
			if (fetchCount === this.listUsersFetchCount && !this.isListDeleted && !this.isDisposed) {
				const delay = this.listUsersRetryDelay;
				this.listUsersRetryDelay = Math.min(delay * 2, LIST_USERS_RETRY_MAX_MS);
				this.listUsersRetryTimer = setTimeout(() => {
					this.listUsersRetryTimer = null;
					this.updateListUsers();
				}, delay);
			}
			return;
		}

		// 読み込み中に次の読み込みが始まっていれば古い結果は使わない
		if (fetchCount !== this.listUsersFetchCount) return;

		this.listUsersRetryDelay = LIST_USERS_RETRY_INITIAL_MS;

		const membershipsMap: Record<string, Pick<MiUserListMembership, 'withReplies'> | undefined> = {};
		for (const membership of memberships) {
			membershipsMap[membership.userId] = {
				withReplies: membership.withReplies,
			};
		}
		this.membershipsMap = membershipsMap;
	}

	@bindThis
	private async onNote(note: Packed<'Note'>) {
		const isMe = this.user!.id === note.userId;

		// チャンネル投稿は無視する
		if (note.channelId) return;

		if (this.withFiles && (note.fileIds == null || note.fileIds.length === 0)) return;

		if (!Object.hasOwn(this.membershipsMap, note.userId)) return;

		if (!this.isNoteVisibleForMe(note)) return;

		if (note.reply) {
			const reply = note.reply;
			// 「チャンネル接続主への返信」「チャンネル接続主が行った返信」「投稿者の投稿者自身への返信」は、設定にかかわらず対象
			if (reply.userId !== this.user!.id && !isMe && reply.userId !== note.userId) {
				// それ以外の返信は「返信を含める」が有効なメンバーのものだけを対象とし、自分が見られない投稿への返信は弾く
				if (!this.membershipsMap[note.userId]?.withReplies) return;
				if (!this.isNoteVisibleForMe(reply)) return;
			}
		}

		if (isRenotePacked(note) && !isQuotePacked(note) && !this.withRenotes) return;

		if (this.isNoteMutedOrBlocked(note)) return;

		const filtered = await this.noteStreamingHidingService.filter(note, this.user?.id ?? null);
		if (!filtered) return;
		// eslint-disable-next-line no-param-reassign -- これ以降元の Note オブジェクトは見てはいけないので、いっそ再代入した方が安全
		note = filtered;

		const packed = await this.noteEntityService.withMyRenoteReaction(note, this.user?.id ?? null);

		// 処理中にリストが削除されていれば送らない
		if (this.isListDeleted) return;

		this.send('note', packed);
	}

	@bindThis
	private clearListUsersRetry() {
		if (this.listUsersRetryTimer != null) {
			clearTimeout(this.listUsersRetryTimer);
			this.listUsersRetryTimer = null;
		}
	}

	@bindThis
	public dispose() {
		this.isDisposed = true;
		this.clearListUsersRetry();

		// Unsubscribe events
		this.subscriber.off(`userListStream:${this.listId}`, this.onListEvent);
		this.subscriber.off('notesStream', this.onNote);
	}
}

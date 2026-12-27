/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// ⚠ フォーク: タグの検索をデフォルトタグ運用の「ローカル」に絞る (#441)。上流の取り込みで消えたら気づけるように置く

import { afterAll, afterEach, beforeAll, describe, expect, test } from 'vitest';
import { Test, TestingModule } from '@nestjs/testing';
import type { Config } from '@/config.js';
import { GlobalModule } from '@/GlobalModule.js';
import { CoreModule } from '@/core/CoreModule.js';
import { NoteEntityService } from '@/core/entities/NoteEntityService.js';
import { IdService } from '@/core/IdService.js';
import { QueryService } from '@/core/QueryService.js';
import { DI } from '@/di-symbols.js';
import type { MiLocalUser } from '@/models/User.js';
import type { MiNote, NotesRepository, UserProfilesRepository, UsersRepository } from '@/models/_.js';
import SearchByTagEndpoint from '@/server/api/endpoints/notes/search-by-tag.js';

describe('notes/search-by-tag (defaultTag)', () => {
	let app: TestingModule;
	let config: Config;
	let originalDefaultTag: Config['defaultTag'];
	let idService: IdService;
	let notesRepository: NotesRepository;
	let usersRepository: UsersRepository;
	let userProfilesRepository: UserProfilesRepository;
	let endpoint: SearchByTagEndpoint;
	let me: MiLocalUser;
	let localUntagged: MiNote;
	let remoteDefaultTagged: MiNote;
	let remoteOther: MiNote;

	async function createNote(host: string | null, tags: string[]) {
		const userId = idService.gen();
		await usersRepository.insert({ id: userId, username: `u_${userId}`, usernameLower: `u_${userId}`, host });
		await userProfilesRepository.insert({ userId });
		const id = idService.gen();
		await notesRepository.insert({ id, userId, userHost: host, text: 'hello', visibility: 'public', tags });
		return await notesRepository.findOneByOrFail({ id });
	}

	async function search(params: Record<string, unknown>) {
		const notes = await endpoint.exec(params as Parameters<typeof endpoint.exec>[0], me, null) as { id: string }[];
		return notes.map(note => note.id).sort();
	}

	beforeAll(async () => {
		app = await Test.createTestingModule({ imports: [GlobalModule, CoreModule] }).compile();
		await app.init();
		config = app.get<Config>(DI.config);
		originalDefaultTag = config.defaultTag;
		idService = app.get(IdService);
		notesRepository = app.get(DI.notesRepository);
		usersRepository = app.get(DI.usersRepository);
		userProfilesRepository = app.get(DI.userProfilesRepository);
		endpoint = new SearchByTagEndpoint(config, notesRepository, app.get(NoteEntityService), app.get(QueryService));

		localUntagged = await createNote(null, ['precure']);
		remoteDefaultTagged = await createNote('sister.example', ['precure', 'delmulin']);
		remoteOther = await createNote('other.example', ['precure']);
		const other = await createNote(null, ['delmulin']);
		// 未ログインだと上流の仕様で自サーバーの投稿しか返らないので、ログインして検索する
		me = await usersRepository.findOneByOrFail({ id: other.userId }) as MiLocalUser;
	});

	afterEach(() => {
		config.defaultTag = originalDefaultTag;
	});

	afterAll(async () => {
		await notesRepository.createQueryBuilder().delete().execute();
		await userProfilesRepository.createQueryBuilder().delete().execute();
		await usersRepository.createQueryBuilder().delete().execute();
		await app.close();
	});

	test.each([
		{ tag: 'precure' },
		{ query: [['precure']] },
	])('defaultTag 付きの投稿と自サーバーの投稿だけを返す: %j', async (params) => {
		config.defaultTag = { tag: 'DelMulin' };
		expect(await search(params)).toEqual([localUntagged.id, remoteDefaultTagged.id].sort());
	});

	test('defaultTag が無ければ上流と同じく全体を返す', async () => {
		config.defaultTag = { tag: null as unknown as string };
		expect(await search({ tag: 'precure' })).toEqual([localUntagged.id, remoteDefaultTagged.id, remoteOther.id].sort());
	});
});

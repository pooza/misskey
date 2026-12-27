/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Injectable } from '@nestjs/common';
import { Endpoint } from '@/server/api/endpoint-base.js';
import type { RegistrationTicketsRepository } from '@/models/_.js';
import { InviteCodeEntityService } from '@/core/entities/InviteCodeEntityService.js';
import { IdService } from '@/core/IdService.js';
import { DI } from '@/di-symbols.js';
import { generateInviteCode } from '@/misc/generate-invite-code.js';
import { ModerationLogService } from '@/core/ModerationLogService.js';
import { ApiError } from '../../../error.js';

export const meta = {
	tags: ['admin'],

	requireCredential: true,
	requireModerator: true,
	kind: 'write:admin:invite-codes',

	errors: {
		invalidDateTime: {
			message: 'Invalid date-time format',
			code: 'INVALID_DATE_TIME',
			id: 'f1380b15-3760-4c6c-a1db-5c3aaf1cbd49',
		},
		// ⚠ フォーク: 過ぎた期限を拒む (#470)
		expirationInPast: {
			message: 'The expiration date must be in the future.',
			code: 'EXPIRATION_IN_PAST',
			id: '7d0f6d0c-5a0e-4c55-9a0b-0d8f6c1f4b70',
		},
	},

	res: {
		type: 'array',
		optional: false, nullable: false,
		items: {
			type: 'object',
			optional: false, nullable: false,
			ref: 'InviteCode',
		},
	},
} as const;

export const paramDef = {
	type: 'object',
	properties: {
		// ⚠ フォーク: 招待は 1 本ずつ・期限付きに限る (#470)。上流は 100 本まで・無期限も可
		count: { type: 'integer', minimum: 1, maximum: 1, default: 1 },
		expiresAt: { type: 'string' },
	},
	required: ['expiresAt'],
} as const;

@Injectable()
export default class extends Endpoint<typeof meta, typeof paramDef> { // eslint-disable-line import/no-default-export
	constructor(
		@Inject(DI.registrationTicketsRepository)
		private registrationTicketsRepository: RegistrationTicketsRepository,

		private inviteCodeEntityService: InviteCodeEntityService,
		private idService: IdService,
		private moderationLogService: ModerationLogService,
	) {
		super(meta, paramDef, async (ps, me) => {
			const expiresAt = new Date(ps.expiresAt);
			if (isNaN(expiresAt.getTime())) {
				throw new ApiError(meta.errors.invalidDateTime);
			}
			if (expiresAt.getTime() <= Date.now()) {
				throw new ApiError(meta.errors.expirationInPast);
			}

			const ticketsPromises = [];

			for (let i = 0; i < ps.count; i++) {
				ticketsPromises.push(this.registrationTicketsRepository.insertOne({
					id: this.idService.gen(),
					createdBy: me,
					createdById: me.id,
					expiresAt,
					code: generateInviteCode(),
				}));
			}

			const tickets = await Promise.all(ticketsPromises);

			this.moderationLogService.log(me, 'createInvitation', {
				invitations: tickets,
			});

			return await this.inviteCodeEntityService.packMany(tickets, me);
		});
	}
}

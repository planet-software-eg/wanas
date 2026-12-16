import { pgTable, text, timestamp, uuid, index, jsonb } from 'drizzle-orm/pg-core';
export const conversations = pgTable('conversations', {
 id: uuid().primaryKey().defaultRandom(), owner: text().notNull(), title: text().notNull(),
 updatedAt: timestamp('updated_at', {withTimezone:true}).notNull().defaultNow(),
}, t => [index('conversations_owner_idx').on(t.owner)]);
export const messages = pgTable('messages', {
 id: uuid().primaryKey().defaultRandom(), conversationId: uuid('conversation_id').notNull().references(()=>conversations.id,{onDelete:'cascade'}),
 role: text().notNull(), content: text().notNull(),
 imageMime: text('image_mime'), imageData: text('image_data'),
 createdAt: timestamp('created_at',{withTimezone:true}).notNull().defaultNow(),
}, t => [index('messages_conversation_idx').on(t.conversationId)]);

export const preferences = pgTable('preferences', {
 owner: text().primaryKey(), settings: jsonb().$type<import('../shared/settings.js').Settings>().notNull(),
});

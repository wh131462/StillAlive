import { PERSON_CUSTOM_FIELD_VALUE_MAX_LENGTH, type ProfileCollectionField } from '@still-alive/types';
import { MBTI_TYPES } from '../people/person-profile';

export const PROFILE_COLLECTION_CONTACTS_MAX = 10;
export const PROFILE_COLLECTION_CUSTOM_FIELDS_MAX = 10;
export const PROFILE_COLLECTION_IMPORTANT_DATES_MAX = 20;
export const PROFILE_COLLECTION_CONTACT_TYPE_MAX_LENGTH = 16;
export const PROFILE_COLLECTION_CONTACT_VALUE_MAX_LENGTH = 100;
export const PROFILE_COLLECTION_CUSTOM_FIELD_KEY_MAX_LENGTH = 20;
export const PROFILE_COLLECTION_IMPORTANT_DATE_NAME_MAX_LENGTH = 30;
export const PROFILE_COLLECTION_IMPORTANT_DATE_NOTE_MAX_LENGTH = 100;

export interface ProfileCollectionTagOption {
  id: string;
  label: string;
  group: string | null;
}

export interface ProfileCollectionChoiceOption {
  id: string;
  label: string;
}

export interface ProfileCollectionTagsGroup {
  label: string;
  multiple: boolean;
  options: ProfileCollectionChoiceOption[];
}

export interface ProfileCollectionTagsCustom {
  label: string;
  placeholder?: string;
  maxItems: number;
  maxLength: number;
}

interface FormFieldBase {
  key: string;
  label: string;
  description?: string;
}

export interface ProfileCollectionTextField extends FormFieldBase {
  type: 'text';
  maxLength: number;
  placeholder?: string;
}

export interface ProfileCollectionLongTextField extends FormFieldBase {
  type: 'longText';
  maxLength: number;
  placeholder?: string;
}

export interface ProfileCollectionDateField extends FormFieldBase {
  type: 'date';
}

export interface ProfileCollectionChoiceField extends FormFieldBase {
  type: 'choice';
  options: ProfileCollectionChoiceOption[];
  multiple?: boolean;
}

export interface ProfileCollectionBirthdayField extends FormFieldBase {
  type: 'birthday';
}

export interface ProfileCollectionTagsField extends FormFieldBase {
  type: 'tags';
  newKey?: string;
  groups: ProfileCollectionTagsGroup[];
  custom?: ProfileCollectionTagsCustom;
}

export type ProfileCollectionListItemField =
  | (FormFieldBase & { type: 'text' | 'longText'; maxLength: number; placeholder?: string; required?: boolean; span?: 1 | 2 })
  | (FormFieldBase & { type: 'date'; required?: boolean; span?: 1 | 2 });

export interface ProfileCollectionListField extends FormFieldBase {
  type: 'list';
  maxItems: number;
  itemFields: ProfileCollectionListItemField[];
  uniqueBy?: string[];
}

export type ProfileCollectionFormField =
  | ProfileCollectionTextField
  | ProfileCollectionLongTextField
  | ProfileCollectionDateField
  | ProfileCollectionChoiceField
  | ProfileCollectionBirthdayField
  | ProfileCollectionTagsField
  | ProfileCollectionListField;

const FIELD_COPY: Record<ProfileCollectionField, { label: string; hint?: string }> = {
  name: { label: '姓名', hint: '对方希望的称呼' },
  nickname: { label: '昵称' },
  bio: { label: '个人简介' },
  gender: { label: '性别' },
  birthday: { label: '生日', hint: '公历或农历都可以' },
  mbti: { label: 'MBTI' },
  customTags: { label: '人物标签', hint: '可选已有标签或新建' },
  contacts: { label: '联系方式', hint: '手机、微信、邮箱等' },
  customFields: { label: '自定义资料', hint: '添加名称和内容' },
  importantDates: { label: '重要日期', hint: '只补充日期，不开启提醒' },
};

export const PROFILE_COLLECTION_FIELD_COPY = FIELD_COPY;

export function buildProfileCollectionFormFields(fields: readonly ProfileCollectionField[], tagOptions: readonly ProfileCollectionTagOption[]): ProfileCollectionFormField[] {
  return fields.map((field) => fieldForm(field, tagOptions));
}

function fieldForm(field: ProfileCollectionField, tagOptions: readonly ProfileCollectionTagOption[]): ProfileCollectionFormField {
  const label = FIELD_COPY[field].label;
  switch (field) {
    case 'name':
      return { key: field, label, type: 'text', maxLength: 40 };
    case 'nickname':
      return { key: field, label, type: 'text', maxLength: 30 };
    case 'bio':
      return { key: field, label, type: 'longText', maxLength: 500 };
    case 'gender':
      return { key: field, label, type: 'choice', options: [{ id: 'female', label: '女' }, { id: 'male', label: '男' }, { id: 'other', label: '其他' }, { id: '', label: '暂不填写' }] };
    case 'birthday':
      return { key: field, label, type: 'birthday' };
    case 'mbti':
      return { key: field, label, type: 'choice', options: [...MBTI_TYPES.map((value) => ({ id: value, label: value })), { id: '', label: '暂不填写' }] };
    case 'customTags':
      return {
        key: field,
        label,
        type: 'tags',
        newKey: 'newCustomTags',
        groups: buildTagGroups(tagOptions),
        custom: { label: '添加自己的描述', placeholder: '例如：喜欢远足', maxItems: 20, maxLength: 24 },
      };
    case 'contacts':
      return {
        key: field,
        label,
        type: 'list',
        maxItems: PROFILE_COLLECTION_CONTACTS_MAX,
        uniqueBy: ['type', 'value'],
        itemFields: [
          { key: 'type', label: '类型', type: 'text', maxLength: PROFILE_COLLECTION_CONTACT_TYPE_MAX_LENGTH, placeholder: '类型，如微信', required: true },
          { key: 'value', label: '内容', type: 'text', maxLength: PROFILE_COLLECTION_CONTACT_VALUE_MAX_LENGTH, placeholder: '号码或账号', required: true },
        ],
      };
    case 'customFields':
      return {
        key: field,
        label,
        type: 'list',
        maxItems: PROFILE_COLLECTION_CUSTOM_FIELDS_MAX,
        uniqueBy: ['key'],
        itemFields: [
          { key: 'key', label: '名称', type: 'text', maxLength: PROFILE_COLLECTION_CUSTOM_FIELD_KEY_MAX_LENGTH, placeholder: '名称，如喜欢的咖啡', required: true, span: 2 },
          { key: 'value', label: '内容', type: 'longText', maxLength: PERSON_CUSTOM_FIELD_VALUE_MAX_LENGTH, placeholder: '内容', required: true, span: 2 },
        ],
      };
    case 'importantDates':
      return {
        key: field,
        label,
        description: '只补充日期，不会开启提醒。',
        type: 'list',
        maxItems: PROFILE_COLLECTION_IMPORTANT_DATES_MAX,
        uniqueBy: ['name', 'date'],
        itemFields: [
          { key: 'name', label: '名称', type: 'text', maxLength: PROFILE_COLLECTION_IMPORTANT_DATE_NAME_MAX_LENGTH, placeholder: '例如：相识纪念日', required: true },
          { key: 'date', label: '日期', type: 'date', required: true },
          { key: 'note', label: '备注', type: 'text', maxLength: PROFILE_COLLECTION_IMPORTANT_DATE_NOTE_MAX_LENGTH, placeholder: '补充说明（可选）', span: 2 },
        ],
      };
  }
}

function buildTagGroups(tags: readonly ProfileCollectionTagOption[]): ProfileCollectionTagsGroup[] {
  const groups = new Map<string, ProfileCollectionTagsGroup>();
  for (const tag of tags) {
    const key = tag.group ?? '';
    let group = groups.get(key);
    if (!group) {
      group = { label: tag.group ?? '更多描述', multiple: !tag.group, options: [] };
      groups.set(key, group);
    }
    group.options.push({ id: tag.id, label: tag.label });
  }
  return [...groups.values()];
}

// Native Flowbot services. See docs/CODE_TELEGRAM.md for migration differences.
export const nativeFunctionHelp = [
  {
    name: "add_label",
    signature: "add_label(label_name, client_id)",
    group: "Списки и метки",
  },
  {
    name: "add_to_list",
    signature: "add_to_list(spisok, client_id)",
    group: "Списки и метки",
  },
  {
    name: "barcode_generate",
    signature: "barcode_generate(text, barcode_class, without_text)",
    group: "QR и штрихкоды",
  },
  {
    name: "clear_list",
    signature: "clear_list(list_id)",
    group: "Списки и метки",
  },
  {
    name: "count_occurrences",
    signature: "count_occurrences(array, element)",
    group: "Списки и метки",
  },
  {
    name: "count_of_clients_with_label",
    signature: "count_of_clients_with_label(label_name)",
    group: "Списки и метки",
  },
  {
    name: "create_label",
    signature: "create_label(label_name)",
    group: "Списки и метки",
  },
  {
    name: "create_label_if_not_exist",
    signature: "create_label_if_not_exist(name, color)",
    group: "Списки и метки",
  },
  {
    name: "create_list",
    signature: "create_list(spisok)",
    group: "Списки и метки",
  },
  {
    name: "create_list_if_not_exist",
    signature: "create_list_if_not_exist(name)",
    group: "Списки и метки",
  },
  {
    name: "delete_pended_messages_from_list",
    signature:
      "delete_pended_messages_from_list(message_id_list, with_not_delete)",
    group: "Переменные и управление",
  },
  {
    name: "find_clients_by_multiple_labels",
    signature: "find_clients_by_multiple_labels(labels_array, names)",
    group: "Списки и метки",
  },
  {
    name: "get_all_client_label_ids",
    signature: "get_all_client_label_ids(client_id)",
    group: "Списки и метки",
  },
  {
    name: "get_all_client_labels",
    signature: "get_all_client_labels(client_id)",
    group: "Списки и метки",
  },
  {
    name: "get_all_client_list_ids",
    signature: "get_all_client_list_ids(client_id)",
    group: "Списки и метки",
  },
  {
    name: "get_client_var",
    signature: "get_client_var(client_id, variable)",
    group: "Переменные и управление",
  },
  {
    name: "get_client_vars",
    signature: "get_client_vars(client_id, names)",
    group: "Переменные и управление",
  },
  {
    name: "has_client_multiple_labels",
    signature: "has_client_multiple_labels(labels_array, names)",
    group: "Списки и метки",
  },
  {
    name: "has_label",
    signature: "has_label(label_name, client_id)",
    group: "Списки и метки",
  },
  {
    name: "inlist",
    signature: "inlist(list_id, client_id)",
    group: "Списки и метки",
  },
  {
    name: "last_message_id",
    signature: "last_message_id()",
    group: "Переменные и управление",
  },
  {
    name: "list_size",
    signature: "list_size(spisok)",
    group: "Списки и метки",
  },
  {
    name: "lists_joint_count",
    signature: "lists_joint_count(massive_list)",
    group: "Списки и метки",
  },
  {
    name: "move_to_list",
    signature: "move_to_list(spisok, client_id)",
    group: "Списки и метки",
  },
  {
    name: "pause_bot",
    signature: "pause_bot(minutes)",
    group: "Переменные и управление",
  },
  {
    name: "proxy",
    signature: "proxy(lnk, one_shot)",
    group: "Ссылки",
  },
  {
    name: "proxy_date",
    signature: "proxy_date(lnk, date, time)",
    group: "Ссылки",
  },
  {
    name: "proxy_timeout",
    signature: "proxy_timeout(lnk, minutes, one_shot)",
    group: "Ссылки",
  },
  {
    name: "qrcode_generate",
    signature: "qrcode_generate(text)",
    group: "QR и штрихкоды",
  },
  {
    name: "random_list_member",
    signature: "random_list_member(list_id)",
    group: "Списки и метки",
  },
  {
    name: "recognize_code",
    signature: "recognize_code(url)",
    group: "QR и штрихкоды",
  },
  {
    name: "remove_from_list",
    signature: "remove_from_list(spisok, client_id)",
    group: "Списки и метки",
  },
  {
    name: "remove_label",
    signature: "remove_label(label_name, client_id)",
    group: "Списки и метки",
  },
  {
    name: "remove_label_everywhere",
    signature: "remove_label_everywhere(label_name)",
    group: "Списки и метки",
  },
  {
    name: "remove_label_from_project",
    signature: "remove_label_from_project(list_id, clear_list)",
    group: "Списки и метки",
  },
  {
    name: "remove_last_message",
    signature: "remove_last_message()",
    group: "Переменные и управление",
  },
  {
    name: "remove_links",
    signature: "remove_links()",
    group: "Ссылки",
  },
  {
    name: "remove_list_from_project",
    signature: "remove_list_from_project(list_id, clear_list)",
    group: "Списки и метки",
  },
  {
    name: "remove_multiple_client_labels",
    signature: "remove_multiple_client_labels(labels_array, names)",
    group: "Списки и метки",
  },
  {
    name: "remove_one_time_links",
    signature: "remove_one_time_links()",
    group: "Ссылки",
  },
  {
    name: "remove_timer_links",
    signature: "remove_timer_links()",
    group: "Ссылки",
  },
  {
    name: "set_client_name",
    signature: "set_client_name(name)",
    group: "Переменные и управление",
  },
  {
    name: "set_client_var",
    signature: "set_client_var(client_id, variable, value)",
    group: "Переменные и управление",
  },
  {
    name: "set_client_vars",
    signature: "set_client_vars(client_id, variables_dict)",
    group: "Переменные и управление",
  },
  {
    name: "short",
    signature: "short(lnk, one_shot)",
    group: "Ссылки",
  },
  {
    name: "short_date",
    signature: "short_date(lnk, date, time)",
    group: "Ссылки",
  },
  {
    name: "short_timeout",
    signature: "short_timeout(lnk, minutes, one_shot)",
    group: "Ссылки",
  },
  {
    name: "some_client_in_list",
    signature: "some_client_in_list(list_id, client_id)",
    group: "Списки и метки",
  },
  {
    name: "tg_get_top",
    signature:
      "tg_get_top(count=1000, shift=0, humanize=False, delimiter=None)",
    group: "Рейтинг Telegram",
  },
  {
    name: "tg_get_user_info",
    signature: "tg_get_user_info()",
    group: "Рейтинг Telegram",
  },
  {
    name: "unpack_list",
    signature: "unpack_list(array, var_name)",
    group: "Переменные и управление",
  },
] as const;

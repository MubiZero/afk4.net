using System.Text;

namespace AFK4.Agent.Service.Cleanup;

/// <summary>
/// Минимум формата KeyValues Steam (<c>config.vdf</c>): ключи и значения в кавычках, вложенность —
/// фигурными скобками, <c>\</c> экранирует символ внутри кавычек. Разбирать файл целиком не нужно:
/// из него вырезается один блок, остальное остаётся байт в байт.
/// </summary>
public static class VdfText
{
    /// <summary>Вырезать все блоки <c>"key" { … }</c> с этим ключом на любой глубине.</summary>
    public static string RemoveBlocks(string text, string key, out int removed)
    {
        removed = 0;
        var output = new StringBuilder(text.Length);
        var index = 0;
        while (index < text.Length)
        {
            var character = text[index];
            if (character == '/' && index + 1 < text.Length && text[index + 1] == '/')
            {
                var lineEnd = text.IndexOf('\n', index);
                lineEnd = lineEnd < 0 ? text.Length : lineEnd;
                output.Append(text, index, lineEnd - index);
                index = lineEnd;
                continue;
            }

            if (character != '"')
            {
                output.Append(character);
                index++;
                continue;
            }

            var tokenEnd = QuotedEnd(text, index);
            var token = text[(index + 1)..(tokenEnd - 1)];
            var afterToken = SkipWhitespace(text, tokenEnd);
            if (string.Equals(token, key, StringComparison.OrdinalIgnoreCase) && afterToken < text.Length && text[afterToken] == '{')
            {
                var blockEnd = BlockEnd(text, afterToken);
                // Вместе с блоком уходит и отступ строки, на которой стоял ключ: файл остаётся ровным.
                TrimTrailingIndent(output);
                index = SkipLineBreak(text, blockEnd);
                removed++;
                continue;
            }

            output.Append(text, index, tokenEnd - index);
            index = tokenEnd;
        }

        return output.ToString();
    }

    /// <summary>
    /// Первый блок <c>"key" { … }</c> на любой глубине — от кавычки ключа до закрывающей скобки.
    /// null — такого блока нет. Отступы внутри блока остаются как в файле.
    /// </summary>
    public static string? ExtractBlock(string text, string key) =>
        FindBlock(text, key) is { } block ? text[block.KeyStart..block.End] : null;

    /// <summary>
    /// Вклеить блок <paramref name="blockText"/> (как его отдал <see cref="ExtractBlock"/>) в первый
    /// блок <paramref name="parentKey"/>: прежние блоки с тем же ключом уходят, остальное в файле
    /// остаётся байт в байт. null — родителя в файле нет.
    /// </summary>
    public static string? UpsertBlock(string text, string parentKey, string key, string blockText)
    {
        var trimmed = RemoveBlocks(text, key, out _);
        if (FindBlock(trimmed, parentKey) is not { } parent)
        {
            return null;
        }

        var newLine = trimmed.Contains("\r\n", StringComparison.Ordinal) ? "\r\n" : "\n";
        var closeBrace = parent.End - 1;
        if (trimmed[closeBrace] != '}')
        {
            // Файл оборван посреди родителя: вклеивать некуда.
            return null;
        }

        var lineStart = trimmed.LastIndexOf('\n', closeBrace) + 1;
        var closingIndent = trimmed[lineStart..closeBrace];
        if (!string.IsNullOrWhiteSpace(closingIndent))
        {
            // Скобка не в начале строки ("Steam" { }): блок встаёт перед ней на своей строке.
            return string.Concat(trimmed[..closeBrace], newLine, "\t", blockText, newLine, trimmed[closeBrace..]);
        }

        return string.Concat(trimmed[..lineStart], closingIndent, "\t", blockText, newLine, trimmed[lineStart..]);
    }

    private static (int KeyStart, int End)? FindBlock(string text, string key)
    {
        var index = 0;
        while (index < text.Length)
        {
            var character = text[index];
            if (character == '/' && index + 1 < text.Length && text[index + 1] == '/')
            {
                var lineEnd = text.IndexOf('\n', index);
                index = lineEnd < 0 ? text.Length : lineEnd;
                continue;
            }

            if (character != '"')
            {
                index++;
                continue;
            }

            var tokenEnd = QuotedEnd(text, index);
            var token = tokenEnd - 1 > index ? text[(index + 1)..(tokenEnd - 1)] : string.Empty;
            var afterToken = SkipWhitespace(text, tokenEnd);
            if (string.Equals(token, key, StringComparison.OrdinalIgnoreCase) && afterToken < text.Length && text[afterToken] == '{')
            {
                return (index, BlockEnd(text, afterToken));
            }

            index = tokenEnd;
        }

        return null;
    }

    private static int QuotedEnd(string text, int start)
    {
        var index = start + 1;
        while (index < text.Length)
        {
            if (text[index] == '\\')
            {
                index += 2;
                continue;
            }

            if (text[index] == '"')
            {
                return index + 1;
            }

            index++;
        }

        return text.Length;
    }

    private static int BlockEnd(string text, int openBrace)
    {
        var depth = 0;
        var index = openBrace;
        while (index < text.Length)
        {
            switch (text[index])
            {
                case '"':
                    index = QuotedEnd(text, index);
                    continue;
                case '{':
                    depth++;
                    break;
                case '}':
                    depth--;
                    if (depth == 0)
                    {
                        return index + 1;
                    }

                    break;
            }

            index++;
        }

        return text.Length;
    }

    private static int SkipWhitespace(string text, int index)
    {
        while (index < text.Length && char.IsWhiteSpace(text[index]))
        {
            index++;
        }

        return index;
    }

    private static int SkipLineBreak(string text, int index)
    {
        if (index < text.Length && text[index] == '\r')
        {
            index++;
        }

        if (index < text.Length && text[index] == '\n')
        {
            index++;
        }

        return index;
    }

    private static void TrimTrailingIndent(StringBuilder output)
    {
        while (output.Length > 0 && output[^1] is ' ' or '\t')
        {
            output.Length--;
        }
    }
}

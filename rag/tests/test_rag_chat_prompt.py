from langchain_core.messages import AIMessage, HumanMessage

from app.prompts.rag_chat import RAG_CHAT_PROMPT


def test_all_system_text_is_one_message_at_the_start():
    """Google's OpenAI-compatible endpoint keeps only the last system message."""
    messages = RAG_CHAT_PROMPT.format_messages(
        context="PASSAGE",
        user_context="PROFILE",
        history=[HumanMessage("Earlier question"), AIMessage("Earlier answer")],
        input="Question",
    )

    assert [m.type for m in messages] == ["system", "human", "ai", "human"]
    system = messages[0].content
    for part in ("Answer strictly based on", "PASSAGE", "PROFILE"):
        assert part in system

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator


class StrictInput(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


class LoginInput(StrictInput):
    identifier: str = Field(min_length=2, max_length=160)
    password: str = Field(min_length=1, max_length=200)
    remember: bool = True

    @field_validator("identifier")
    @classmethod
    def normalize_identifier(cls, value: str) -> str:
        return value.lower()


class ChangePasswordInput(StrictInput):
    currentPassword: str = Field(min_length=1, max_length=200)
    newPassword: str = Field(min_length=12, max_length=200)

    @model_validator(mode="after")
    def require_new_value(self):
        if self.currentPassword == self.newPassword:
            raise ValueError("The new password must be different from the current password.")
        return self
